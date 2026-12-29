// `attachReplica` and `detachReplica` on a desktop-style Switchboard
// (02 "Replicas", 18): who may call them, the owner URL they accept, the
// record they keep, and that detach never deletes a drive this Switchboard
// owns. Replication itself runs in tests/topology/replica.test.ts, across
// processes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import { ATTACH, callIndex, codeOf, DETACH } from "./replica-support.js";

let renown: RenownDouble;
let desktop: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;

const DRIVE = "replica-drive-of-another-owner";
const OWNER = "http://127.0.0.1:9";

const attach = (caller: TestIdentity, ownerUrl = OWNER, driveId = DRIVE) =>
  callIndex(desktop, caller, ATTACH, { ownerUrl, driveId });
const detach = (caller: TestIdentity, driveId = DRIVE) =>
  callIndex(desktop, caller, DETACH, { driveId });

beforeAll(async () => {
  renown = await RenownDouble.start();
  desktop = await startTestSwitchboard({
    renown,
    signInAs: "alice",
    auth: {
      enabled: true,
      resolveIdentity: true,
      requireAuthenticatedCaller: true,
      requireAuthenticatedCallerExemptPaths: [
        "/health",
        "/ready",
        "/graphql/issueyard-public",
      ],
      documentPermissions: { enabled: true },
      defaultProtection: false,
    },
    package: {
      documentModels: `${REPO_ROOT}/document-models/index.ts`,
      processors: `${REPO_ROOT}/processors/index.ts`,
      subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
    },
  });
  alice = await renown.identity("alice", "user");
  bob = await renown.identity("bob", "user");
}, 180_000);

afterAll(async () => {
  await desktop?.stop();
  await renown?.stop();
});

describe("who may attach, and where to", () => {
  it("refuses an account other than the one the device is signed in as", async () => {
    expect(codeOf(await attach(bob))).toBe("FORBIDDEN");
    expect(codeOf(await detach(bob))).toBe("FORBIDDEN");
    expect((await detach(alice)).data).toEqual({ detachReplica: false });
  });

  it("refuses an owner URL that is neither https nor on this computer", async () => {
    expect(codeOf(await attach(alice, "http://example.com"))).toBe(
      "INVALID_INPUT",
    );
    expect(codeOf(await attach(alice, "ftp://127.0.0.1"))).toBe(
      "INVALID_INPUT",
    );
    expect((await detach(alice)).data).toEqual({ detachReplica: false });
  });

  it("refuses this Switchboard as the owner", async () => {
    expect(codeOf(await attach(alice, desktop.url))).toBe("INVALID_INPUT");
  });
});

describe("the replica record", () => {
  it("reuses an attachment and refuses to silently replace its owner", async () => {
    expect((await attach(alice)).data).toEqual({ attachReplica: true });
    expect((await attach(alice)).data).toEqual({ attachReplica: true });
    expect(codeOf(await attach(alice, "https://home.example.com"))).toBe(
      "INVALID_INPUT",
    );
    expect((await attach(alice)).data).toEqual({ attachReplica: true });
    expect((await detach(alice)).data).toEqual({ detachReplica: true });
    expect((await detach(alice)).data).toEqual({ detachReplica: false });
  });

  it("never deletes a drive it owns when asked to detach it", async () => {
    const created = await callIndex<{
      createWorkspace: { workspaceId: string; driveId: string };
    }>(
      desktop,
      alice,
      `mutation { createWorkspace(input: { name: "Own", slug: "own" }) { workspaceId driveId } }`,
    );
    expect(created.errors).toBeUndefined();
    const { driveId } = created.data!.createWorkspace;
    expect(codeOf(await attach(alice, OWNER, driveId))).toBe("INVALID_INPUT");
    expect((await detach(alice, driveId)).data).toEqual({
      detachReplica: false,
    });
    expect(await desktop.client.read.get(driveId)).toBeDefined();
  }, 60_000);
});
