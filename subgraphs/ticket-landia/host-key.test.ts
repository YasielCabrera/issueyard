// The host key's delegation below the HTTP layer, with a real Renown instance
// on files under .ph/ and the Renown double's console session. The route as
// the Switchboard serves it, with real tokens, is in tests/desktop/.
import { RenownBuilder, type Renown } from "@renown/sdk/node";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { RenownDouble } from "../../tests/harness/renown/index.ts";
import {
  handleHostKey,
  HostKeyDelegation,
  type HostKeyRouteDeps,
  type HostKeyStatus,
} from "./host-key.ts";

const ORIGIN = "http://127.0.0.1:6879";
let double: RenownDouble;
let owner: string;
let other: string;
let root: string;
let renown: Renown;
let delegated: number;

beforeAll(async () => {
  double = await RenownDouble.start();
  owner = double.account("owner");
  other = double.account("other");
});
afterAll(() => double.stop());

beforeEach(async () => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "host-key-test-"));
  renown = await new RenownBuilder("switchboard", {
    keyPath: path.join(root, ".ph", ".keypair.json"),
    storagePath: path.join(root, ".ph", ".renown.json"),
    baseUrl: double.url,
  }).build();
  delegated = 0;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function delegation(timeoutMs?: number) {
  return new HostKeyDelegation(renown, {
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    now: () => new Date(),
    onDelegated: () => (delegated += 1),
    log: () => undefined,
  });
}

function approve(approveUrl: string, account: string) {
  return double.approveConsole(approveUrl, account);
}

async function settle(
  subject: HostKeyDelegation,
  address: string,
): Promise<HostKeyStatus> {
  let status = subject.status(address);
  for (let i = 0; i < 100 && status.state === "pending"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    status = subject.status(address);
  }
  return status;
}

it("opens a console session for the host key and signs as the owner once approved", async () => {
  const subject = delegation();
  expect(subject.status(owner)).toEqual({ state: "none", did: renown.did });
  const started = subject.start(owner, false);
  if (started.state !== "pending") throw new Error(started.state);
  const url = new URL(started.approveUrl);
  expect(`${url.origin}${url.pathname}`).toBe(`${double.url}/console`);
  expect(url.searchParams.get("connect")).toBe(renown.did);
  expect(url.searchParams.get("app")).toBe(renown.did);
  // Asking again while the approval is under way changes nothing.
  expect(subject.start(owner, false)).toEqual(started);

  await approve(started.approveUrl, "owner");
  expect(await settle(subject, owner)).toMatchObject({
    state: "delegated",
    did: renown.did,
    address: owner,
  });
  expect(renown.signer.user?.address.toLowerCase()).toBe(owner);
  expect(delegated).toBe(1);
  // Idempotent: a valid delegation starts nothing.
  expect(subject.start(owner, false).state).toBe("delegated");
  expect(double.consoleApprovals).toHaveLength(1);
});

it("reports an approval nobody finished, and opens a new session when asked again", async () => {
  const subject = delegation(1_000);
  const first = subject.start(owner, false);
  expect(await settle(subject, owner)).toMatchObject({
    state: "unfinished",
    reason: "timed-out",
  });
  const second = subject.start(owner, false);
  if (second.state !== "pending" || first.state !== "pending") {
    throw new Error("expected two approvals");
  }
  expect(second.approveUrl).not.toBe(first.approveUrl);
  await approve(second.approveUrl, "owner");
  expect((await settle(subject, owner)).state).toBe("delegated");
});

it("drops an approval made with another wallet", async () => {
  const subject = delegation();
  const started = subject.start(owner, false);
  if (started.state !== "pending") throw new Error(started.state);
  await approve(started.approveUrl, "other");
  expect(await settle(subject, owner)).toEqual({
    state: "unfinished",
    did: renown.did,
    reason: "wrong-address",
    address: other,
  });
  expect(renown.user).toBeUndefined();
  expect(renown.signer.user).toBeUndefined();
  expect(delegated).toBe(0);
});

it("restarts an approval under way when asked", async () => {
  const subject = delegation();
  const first = subject.start(owner, false);
  const second = subject.start(owner, true);
  if (first.state !== "pending" || second.state !== "pending") {
    throw new Error("expected two approvals");
  }
  expect(second.approveUrl).not.toBe(first.approveUrl);
  await approve(first.approveUrl, "owner");
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(subject.status(owner).state).toBe("pending");
  await approve(second.approveUrl, "owner");
  expect((await settle(subject, owner)).state).toBe("delegated");
});

function routeDeps(claimedBy?: string): HostKeyRouteDeps {
  const dir = path.join(root, claimedBy ?? "unclaimed", "ticket-landia");
  mkdirSync(dir, { recursive: true });
  if (claimedBy) {
    writeFileSync(
      path.join(dir, "install.json"),
      JSON.stringify({ address: claimedBy, claimedAt: "2026-12-01T00:00:00Z" }),
    );
  }
  return {
    dir,
    allowedOrigin: ORIGIN,
    // Short, so the approval this test leaves open stops polling soon.
    delegation: delegation(3_000),
    warn: () => undefined,
  };
}

async function code(response: Response) {
  return {
    status: response.status,
    code: ((await response.json()) as { error?: { code: string } }).error?.code,
  };
}

it("answers only the install's owner, from the Connect origin", async () => {
  const claimed = routeDeps(owner.toUpperCase().replace("0X", "0x"));
  expect(
    await code(handleHostKey("start", ORIGIN, undefined, claimed)),
  ).toEqual({ status: 401, code: "UNAUTHENTICATED" });
  expect(
    await code(
      handleHostKey(
        "start",
        "http://evil.example",
        { address: owner },
        claimed,
      ),
    ),
  ).toEqual({ status: 403, code: "ORIGIN_NOT_ALLOWED" });
  expect(
    await code(handleHostKey("start", ORIGIN, { address: other }, claimed)),
  ).toEqual({ status: 403, code: "NOT_OWNER" });
  expect(
    await code(
      handleHostKey("status", ORIGIN, { address: owner }, routeDeps()),
    ),
  ).toEqual({ status: 409, code: "NOT_CLAIMED" });
  expect(
    await code(
      handleHostKey(
        "status",
        ORIGIN,
        { address: owner },
        { ...claimed, delegation: undefined },
      ),
    ),
  ).toEqual({ status: 503, code: "HOST_IDENTITY_UNAVAILABLE" });

  const status = handleHostKey("status", null, { address: owner }, claimed);
  expect(await status.json()).toEqual({ state: "none", did: renown.did });
  const started = handleHostKey("start", ORIGIN, { address: owner }, claimed);
  expect(await started.json()).toMatchObject({ state: "pending" });
});
