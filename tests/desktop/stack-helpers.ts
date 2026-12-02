// Shared by the tests/desktop/stack-*.test.ts files, which start the desktop
// host in CI mode for real through ./stack.ts, one stack at a time, on 17879
// and 16879, or on TICKET_LANDIA_TEST_SWITCHBOARD_PORT and
// TICKET_LANDIA_TEST_CONNECT_PORT. Opt-in: `pnpm test:desktop` sets
// TICKET_LANDIA_STACK_TESTS=1.
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import {
  buildDesktopStack,
  type DesktopStack,
  projectRoot,
  StackStartError,
} from "./stack.ts";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import { type HostKeyBody, hostKeyRoute } from "./switchboard-client.ts";

/** Whether this run starts stacks: `pnpm test:desktop` and the CI browser shards set it. */
export const stackTests = Boolean(process.env.TICKET_LANDIA_STACK_TESTS);

export const switchboardPort = Number(
  process.env.TICKET_LANDIA_TEST_SWITCHBOARD_PORT ?? 17_879,
);
export const connectPort = Number(
  process.env.TICKET_LANDIA_TEST_CONNECT_PORT ?? 16_879,
);
export const ports = { switchboardPort, connectPort };
export const START = 180_000;

/** The local addresses of the sockets listening on `port`, from /proc/net/tcp and tcp6. */
export function listeners(port: number): string[] {
  const hexPort = port.toString(16).toUpperCase().padStart(4, "0");
  const found: string[] = [];
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    if (!existsSync(file)) {
      continue;
    }
    for (const line of readFileSync(file, "utf8").split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      const local = fields[1] ?? "";
      if (fields[3] !== "0A" || !local.endsWith(`:${hexPort}`)) {
        continue;
      }
      const hex = local.split(":")[0] ?? "";
      found.push(
        hex.length === 8
          ? (hex.match(/../g) ?? [])
              .reverse()
              .map((b) => Number.parseInt(b, 16))
              .join(".")
          : `[${hex}]`,
      );
    }
  }
  return found;
}

/** Whether a TCP connection to `host:port` succeeds. */
export function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      resolve(false);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter(
      (a) =>
        a &&
        !a.internal &&
        !(a.family === "IPv6" && a.address.startsWith("fe80")),
    )
    .map((a) => a!.address);
}

export async function expectStartFailure(
  start: Promise<unknown>,
): Promise<StackStartError> {
  const error = await start.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StackStartError);
  return error as StackStartError;
}

/** The JSON block of spec 14 §3, which the desktop build's `connect.reactor` must equal. */
export function specReactorBlock(): unknown {
  const spec = readFileSync(
    path.join(projectRoot, "docs", "specs", "14-security.md"),
    "utf8",
  );
  const section = spec.slice(spec.indexOf("## 3. Settings per shape"));
  const json = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
  if (!json) {
    throw new Error("spec 14 §3 has no JSON block");
  }
  return (JSON.parse(json) as { connect: { reactor: unknown } }).connect
    .reactor;
}

/** `GET /d/system` as `token`: 200 for the admin, 404 for a caller who may not read it. */
export async function systemDriveStatus(switchboardUrl: string, token: string) {
  const response = await fetch(`${switchboardUrl}/d/system`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return response.status;
}

export function claim(
  stack: DesktopStack,
  token: string,
  origin = stack.connectUrl,
) {
  return fetch(`${stack.switchboardUrl}/api/ticket-landia/bootstrap/claim`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, origin },
  });
}

/**
 * Starts the host key's approval as the owner, approves it on the double's
 * console page with the owner's wallet, and waits for the delegation.
 */
export async function delegateHostKey(
  stack: DesktopStack,
  renown: RenownDouble,
  owner: TestIdentity,
): Promise<HostKeyBody> {
  const url = stack.switchboardUrl;
  const started = await hostKeyRoute(
    url,
    await owner.bearerToken(),
    "start",
    stack.connectUrl,
  );
  expect(started.body.state).toBe("pending");
  await renown.approveConsole(started.body.approveUrl ?? "", owner.name);
  let status = started.body;
  for (let i = 0; i < 60 && status.state === "pending"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    status = (await hostKeyRoute(url, await owner.bearerToken(), "status"))
      .body;
  }
  return status;
}

export type Doubles = {
  renown: RenownDouble;
  owner: TestIdentity;
  other: TestIdentity;
};

/**
 * Builds once before the file's tests, and starts the Renown double with
 * the `owner` and `other` identities, whose wallets its console page offers.
 */
export function useDoubles(): () => Doubles {
  let doubles: Doubles | undefined;
  beforeAllBuilt(async () => {
    const renown = await RenownDouble.start();
    doubles = {
      renown,
      owner: await renown.identity("owner"),
      other: await renown.identity("other"),
    };
    renown.account("owner");
    renown.account("other");
  });

  afterAll(async () => {
    await doubles?.renown.stop();
  });
  return () => {
    if (!doubles) {
      throw new Error("the Renown double did not start");
    }
    return doubles;
  };
}

/** Builds once before the file's tests. */
export function useBuild(): void {
  beforeAllBuilt(async () => {});
}

function beforeAllBuilt(setup: () => Promise<void>): void {
  beforeAll(async () => {
    buildDesktopStack();
    await setup();
  }, 600_000);
}
