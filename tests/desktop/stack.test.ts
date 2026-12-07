// The desktop host in CI mode, started for real through ./stack.ts. Opt-in:
// `pnpm test:desktop` sets TICKET_LANDIA_STACK_TESTS=1. The suite builds once,
// then starts the stack several times, one at a time, on 17879 and 16879, or
// on TICKET_LANDIA_TEST_SWITCHBOARD_PORT and TICKET_LANDIA_TEST_CONNECT_PORT.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  rmSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildDesktopStack,
  type DesktopStack,
  freshDataDir,
  projectRoot,
  StackStartError,
  startDesktopStack,
  startPhRun,
} from "./stack.ts";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import {
  type HostKeyBody,
  hostKeyRoute,
  switchboardGraphql,
} from "./switchboard-client.ts";

const switchboardPort = Number(
  process.env.TICKET_LANDIA_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(
  process.env.TICKET_LANDIA_TEST_CONNECT_PORT ?? 16879,
);
const ports = { switchboardPort, connectPort };
const START = 180_000;

/** The local addresses of the sockets listening on `port`, from /proc/net/tcp and tcp6. */
function listeners(port: number): string[] {
  const hexPort = port.toString(16).toUpperCase().padStart(4, "0");
  const found: string[] = [];
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      const local = fields[1] ?? "";
      if (fields[3] !== "0A" || !local.endsWith(`:${hexPort}`)) continue;
      const hex = local.split(":")[0] ?? "";
      found.push(
        hex.length === 8
          ? (hex.match(/../g) ?? [])
              .reverse()
              .map((b) => parseInt(b, 16))
              .join(".")
          : `[${hex}]`,
      );
    }
  }
  return found;
}

/** Whether a TCP connection to `host:port` succeeds. */
function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function lanAddresses(): string[] {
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

async function expectStartFailure(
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
function specReactorBlock(): unknown {
  const spec = readFileSync(
    path.join(projectRoot, "docs", "specs", "14-security.md"),
    "utf8",
  );
  const section = spec.slice(spec.indexOf("## 3. Settings per shape"));
  const json = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
  if (!json) throw new Error("spec 14 §3 has no JSON block");
  return (JSON.parse(json) as { connect: { reactor: unknown } }).connect
    .reactor;
}

/** `GET /d/system` as `token`: 200 for the admin, 404 for a caller who may not read it. */
async function systemDriveStatus(switchboardUrl: string, token: string) {
  const response = await fetch(`${switchboardUrl}/d/system`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return response.status;
}

function claim(stack: DesktopStack, token: string, origin = stack.connectUrl) {
  return fetch(`${stack.switchboardUrl}/api/ticket-landia/bootstrap/claim`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, origin },
  });
}

/**
 * Starts the host key's approval as the owner, approves it on the double's
 * console page with the owner's wallet, and waits for the delegation.
 */
async function delegateHostKey(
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

describe.skipIf(!process.env.TICKET_LANDIA_STACK_TESTS)(
  "the desktop host in CI mode",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    let other: TestIdentity;
    beforeAll(async () => {
      buildDesktopStack();
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      other = await renown.identity("other");
      // The console page offers the two wallets.
      renown.account("owner");
      renown.account("other");
    }, 600_000);
    afterAll(async () => {
      await renown.stop();
    });

    describe("a fresh install", () => {
      let stack: DesktopStack | undefined;
      const running = (): DesktopStack => {
        if (!stack) throw new Error("the stack did not start");
        return stack;
      };
      beforeAll(async () => {
        stack = await startDesktopStack({ ...ports, renownUrl: renown.url });
      }, START);
      afterAll(async () => {
        if (!stack) return;
        await running().stop();
        // The replica plugin shuts the reactor down inside its onShutdown hook,
        // before the host logs this line.
        expect(running().log()).toContain("[switchboard] Shutdown complete");
      }, 60_000);

      // AC 02-1, AC 14-1, AC 15-2
      it.runIf(process.platform === "linux")(
        "listens on 127.0.0.1 only, on the pinned ports",
        () => {
          expect(listeners(switchboardPort)).toEqual(["127.0.0.1"]);
          expect(listeners(connectPort)).toEqual(["127.0.0.1"]);
        },
      );

      // AC 14-1
      it("can't be reached on the machine's network addresses", async () => {
        for (const address of lanAddresses()) {
          expect(await reachable(address, switchboardPort)).toBe(false);
          expect(await reachable(address, connectPort)).toBe(false);
        }
      });

      // AC 14-1, AC 16-8
      it("answers /health without a token and refuses GraphQL without one", async () => {
        expect((await fetch(`${running().switchboardUrl}/health`)).status).toBe(
          200,
        );
        const graphql = await fetch(`${running().switchboardUrl}/graphql`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "{ __typename }" }),
        });
        expect(graphql.status).toBe(401);
      });

      // AC 02-1, AC 16-8
      it("runs the enforcement flags and the settings of 14 §3", () => {
        const log = running().log();
        // The replica plugin builds the reactor, so the platform's own
        // "Reactor feature flags enabled" line isn't logged; the auth
        // middleware reports that enforcement is on.
        expect(log).toContain(
          "Setting up Auth middleware (policy enforcement: true",
        );
        expect(log).toContain("policy: DOCUMENT_PERMISSIONS");
        expect(log).toContain(
          "anonymous callers are rejected with a 401 before any subgraph, except on /health, /ready, /graphql/ticket-landia-public",
        );
        expect(log).toMatch(
          /composition: 9 plugin\(s\) in order — ticket-landia-bootstrap, ticket-landia-attachment-guard, switchboard-attachments, switchboard-privacy, ticket-landia-reactor-writes, ticket-landia-origin-check, ticket-landia-agent-revocation, ticket-landia-protect-drives, ticket-landia-replica-reactor/,
        );
      });

      // AC 02-1
      it("serves a Connect attached to the Switchboard's drives", async () => {
        const config = (await (
          await fetch(`${running().connectUrl}/powerhouse.config.json`)
        ).json()) as {
          connect: { drives: { defaultDrives: { url: string }[] } };
        };
        expect(config.connect.drives.defaultDrives.map((d) => d.url)).toEqual([
          `http://localhost:${switchboardPort}/d/system`,
        ]);
      });

      // AC 15-2
      it("keeps its stores and both secrets under the user data dir, in the fallback file", () => {
        const ph = path.join(running().dataDir, ".ph");
        expect(existsSync(path.join(ph, "reactor-storage"))).toBe(true);
        expect(existsSync(path.join(ph, "read-storage"))).toBe(true);
        const secrets = path.join(ph, "ticket-landia", "secrets.json");
        expect(statSync(secrets).mode & 0o777).toBe(0o600);
        expect(
          Object.keys(
            JSON.parse(readFileSync(secrets, "utf8")) as Record<string, string>,
          ).sort(),
        ).toEqual([
          "ticket-landia/attachment-signing",
          "ticket-landia/token-key",
        ]);
        expect(running().log()).toContain(
          '"event":"secrets_ready","store":"file","fresh":true',
        );
        expect(running().log()).not.toContain(
          "PH_ATTACHMENT_URL_SIGNING_SECRET is not set",
        );
        for (const identity of [".keypair.json", ".renown.json"]) {
          expect(statSync(path.join(ph, identity)).mode & 0o777).toBe(0o600);
        }
      });

      it("serves the claim route, which needs a token", async () => {
        const claim = await fetch(
          `${running().switchboardUrl}/api/ticket-landia/bootstrap/claim`,
          {
            method: "POST",
            headers: { origin: running().connectUrl },
          },
        );
        expect(claim.status).toBe(401);
        expect(running().log()).toContain('"event":"unclaimed"');
      });

      // AC 16-8
      it("accepts a test identity from the Renown double", async () => {
        // The Switchboard verifies through its own read model, which asks
        // the double (04 "Offline and credential expiry").
        expect(running().log()).toContain(
          "Renown credentials will be verified against this switchboard's own renown read model",
        );
        const graphql = await fetch(`${running().switchboardUrl}/graphql`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${await owner.bearerToken()}`,
          },
          body: JSON.stringify({ query: "{ __typename }" }),
        });
        expect(graphql.status).toBe(200);
        expect(renown.lookups).toContainEqual(
          expect.objectContaining({
            appKey: owner.appKey,
            found: true,
            client: "node",
          }),
        );
      });

      // AC 15-3, AC 14-25
      it("claims the install with a double token: the address is the only admin at once", async () => {
        const ownerToken = await owner.bearerToken();
        const otherToken = await other.bearerToken();
        const url = running().switchboardUrl;
        expect(await systemDriveStatus(url, ownerToken)).toBe(404);

        const foreign = await claim(
          running(),
          ownerToken,
          "http://evil.example",
        );
        expect(foreign.status).toBe(403);
        expect(
          ((await foreign.json()) as { error: { code: string } }).error.code,
        ).toBe("ORIGIN_NOT_ALLOWED");

        const claimed = await claim(running(), ownerToken);
        expect(claimed.status).toBe(200);
        expect(await claimed.json()).toEqual({ restart: false });
        const record = JSON.parse(
          readFileSync(
            path.join(
              running().dataDir,
              ".ph",
              "ticket-landia",
              "install.json",
            ),
            "utf8",
          ),
        ) as { address: string };
        expect(record.address).toBe(owner.address);

        // No restart: the admin list the services read changed in place.
        expect(await systemDriveStatus(url, ownerToken)).toBe(200);
        expect(await systemDriveStatus(url, otherToken)).toBe(404);

        const second = await claim(running(), otherToken);
        expect(second.status).toBe(403);
        expect(await second.json()).toMatchObject({
          error: { code: "INSTALL_CLAIMED", owner: owner.address },
        });
        expect(await systemDriveStatus(url, otherToken)).toBe(404);
        const again = await claim(running(), ownerToken);
        expect(await again.json()).toEqual({ restart: false });
      });

      // AC 14-24
      it("refuses a write mutation on /graphql/r to a signed-in caller who isn't the admin", async () => {
        expect(running().log()).toContain(
          "Reactor subgraph write mutations are refused to callers outside ADMINS",
        );
        const outsider = switchboardGraphql(
          running().switchboardUrl,
          await other.bearerToken(),
        );
        await expect(outsider.nameDrive("system", "renamed")).rejects.toThrow(
          "Forbidden: insufficient permissions to write through the reactor subgraph: only the Switchboard's ADMINS may",
        );
      });

      // AC 15-16
      it("delegates its own key to the owner through Renown's console, without a restart", async () => {
        const url = running().switchboardUrl;
        const connect = running().connectUrl;
        const ownerToken = await owner.bearerToken();
        const bot = switchboardGraphql(url, ownerToken);

        expect(
          (await hostKeyRoute(url, undefined, "start", connect)).status,
        ).toBe(401);
        expect(
          await hostKeyRoute(url, ownerToken, "start", "http://evil.example"),
        ).toMatchObject({
          status: 403,
          body: { error: { code: "ORIGIN_NOT_ALLOWED" } },
        });
        expect(
          await hostKeyRoute(url, await other.bearerToken(), "start", connect),
        ).toMatchObject({
          status: 403,
          body: { error: { code: "NOT_OWNER" } },
        });

        const before = await hostKeyRoute(url, ownerToken, "status");
        expect(before.body.state).toBe("none");
        const hostKey = before.body.did ?? "";
        expect(running().log()).toContain(
          `Switchboard identity initialized: ${hostKey}`,
        );
        const unsigned = await bot.botDrive(owner.address);
        expect(await bot.signers(unsigned)).toContainEqual({
          address: "",
          key: hostKey,
        });

        const delegated = await delegateHostKey(running(), renown, owner);
        expect(delegated).toMatchObject({
          state: "delegated",
          did: hostKey,
          address: owner.address,
        });
        expect(Date.parse(delegated.expiresAt ?? "")).toBeGreaterThan(
          Date.now(),
        );
        // Idempotent: a valid delegation starts no second approval.
        expect(
          (await hostKeyRoute(url, ownerToken, "start", connect)).body.state,
        ).toBe("delegated");
        expect(
          running().log().split('"event":"host_key_approval_started"'),
        ).toHaveLength(2);
        expect(renown.consoleApprovals.map((a) => a.appKey)).toEqual([hostKey]);

        const signed = await bot.botDrive(owner.address);
        expect(await bot.signers(signed)).toContainEqual({
          address: owner.address,
          key: hostKey,
        });
        const credential = path.join(running().dataDir, ".ph", ".renown.json");
        expect(statSync(credential).mode & 0o777).toBe(0o600);
      });
    });

    it(
      "reuses its secrets at the next start and keeps the install unclaimed",
      { tags: ["slow"], timeout: 2 * START },
      async () => {
        const dataDir = freshDataDir("second-start");
        const first = await startDesktopStack({ ...ports, dataDir });
        await first.stop();
        const secrets = path.join(
          dataDir,
          ".ph",
          "ticket-landia",
          "secrets.json",
        );
        const before = readFileSync(secrets, "utf8");
        const second = await startDesktopStack({ ...ports, dataDir });
        try {
          expect(readFileSync(secrets, "utf8")).toBe(before);
          expect(second.log()).toContain(
            '"event":"secrets_ready","store":"file","fresh":false',
          );
          expect(second.log()).toContain('"event":"unclaimed"');
        } finally {
          await second.stop();
          rmSync(dataDir, { recursive: true, force: true });
        }
      },
    );

    it(
      "makes the install record's address the admin at start",
      { tags: ["slow"], timeout: START },
      async () => {
        const dataDir = freshDataDir("record");
        const dir = path.join(dataDir, ".ph", "ticket-landia");
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          path.join(dir, "install.json"),
          JSON.stringify({
            address: "0x00000000000000000000000000000000000000Aa",
            claimedAt: "2026-12-01T00:00:00Z",
          }),
        );
        const stack = await startDesktopStack({ ...ports, dataDir });
        try {
          expect(stack.log()).toContain(
            '"event":"admin_from_install_record","admins":1',
          );
        } finally {
          await stack.stop();
          rmSync(dataDir, { recursive: true, force: true });
        }
      },
    );

    // AC 15-3
    it(
      "sets the claimed address as the only admin, and keeps the host key's delegation, at the next start",
      { tags: ["slow"], timeout: 2 * START },
      async () => {
        const dataDir = freshDataDir("claimed");
        const first = await startDesktopStack({
          ...ports,
          dataDir,
          renownUrl: renown.url,
        });
        let hostKey = "";
        try {
          expect((await claim(first, await owner.bearerToken())).status).toBe(
            200,
          );
          hostKey = (await delegateHostKey(first, renown, owner)).did ?? "";
        } finally {
          await first.stop();
        }
        const second = await startDesktopStack({
          ...ports,
          dataDir,
          renownUrl: renown.url,
        });
        try {
          expect(second.log()).toContain(
            '"event":"admin_from_install_record","admins":1',
          );
          const url = second.switchboardUrl;
          expect(await systemDriveStatus(url, await owner.bearerToken())).toBe(
            200,
          );
          expect(await systemDriveStatus(url, await other.bearerToken())).toBe(
            404,
          );
          // The Switchboard loads the stored credential at start.
          expect(
            (await hostKeyRoute(url, await owner.bearerToken(), "status")).body,
          ).toMatchObject({ state: "delegated", did: hostKey });
          const bot = switchboardGraphql(url, await owner.bearerToken());
          expect(
            await bot.signers(await bot.botDrive(owner.address)),
          ).toContainEqual({ address: owner.address, key: hostKey });
        } finally {
          await second.stop();
          rmSync(dataDir, { recursive: true, force: true });
        }
      },
    );

    // AC 15-4
    it(
      "fails to start, naming the port, when another program holds the pinned port",
      async () => {
        const held = new Set<Socket>();
        const squatter: Server = createServer((socket) => held.add(socket));
        await new Promise<void>((resolve) =>
          squatter.listen(switchboardPort, "127.0.0.1", resolve),
        );
        try {
          const error = await expectStartFailure(startDesktopStack(ports));
          expect(error.exitCode).not.toBe(0);
          expect(error.output).toContain(String(switchboardPort));
          expect(error.output).toMatch(/EADDRINUSE/);
          expect(error.output).not.toMatch(/Falling back to port/);
          expect(await reachable("127.0.0.1", switchboardPort + 1)).toBe(false);
        } finally {
          for (const socket of held) socket.destroy();
          await new Promise((resolve) => squatter.close(resolve));
        }
      },
      START,
    );

    // AC 14-2
    it(
      "carries the 14 §3 reactor block in its build and refuses a contradicting REACTOR_AUTH_ENFORCEMENT",
      async () => {
        const built = JSON.parse(
          readFileSync(
            path.join(
              projectRoot,
              ".ph",
              "connect-build",
              "dist",
              "powerhouse.config.json",
            ),
            "utf8",
          ),
        ) as { connect: { reactor: unknown } };
        expect(built.connect.reactor).toEqual(specReactorBlock());
        const error = await expectStartFailure(
          startDesktopStack({
            ...ports,
            env: { REACTOR_AUTH_ENFORCEMENT: "false" },
          }),
        );
        expect(error.output).toContain("REACTOR_AUTH_ENFORCEMENT");
      },
      START,
    );

    // AC 02-1
    it(
      "starts the hosted switchboard host with exactly its plugins, and no claim route",
      { tags: ["slow"], timeout: START },
      async () => {
        const url = `http://127.0.0.1:${switchboardPort}`;
        const host = await startPhRun({
          args: [
            "switchboard",
            "--port",
            String(switchboardPort),
            "--strictPort",
          ],
          readyUrls: [`${url}/ready`],
          env: { TICKET_LANDIA_DEV: "1" },
        });
        try {
          expect(host.log()).toMatch(
            /composition: 8 plugin\(s\) in order — ticket-landia-hosted-guard, ticket-landia-attachment-guard, switchboard-attachments, switchboard-privacy, ticket-landia-reactor-writes, ticket-landia-origin-check, ticket-landia-agent-revocation, ticket-landia-protect-drives\n/,
          );
          const claim = await fetch(
            `${url}/api/ticket-landia/bootstrap/claim`,
            { method: "POST" },
          );
          expect(claim.status).toBe(404);
        } finally {
          await host.stop();
        }
      },
    );

    // AC 15-1
    it(
      "fails the hosted switchboard start without the variables a hosted start needs, naming each",
      { tags: ["slow"], timeout: START },
      async () => {
        const error = await expectStartFailure(
          startPhRun({
            args: [
              "switchboard",
              "--port",
              String(switchboardPort),
              "--strictPort",
            ],
            readyUrls: [`http://127.0.0.1:${switchboardPort}/ready`],
            env: {
              TICKET_LANDIA_DEV: undefined,
              PH_REACTOR_DATABASE_URL: undefined,
              DATABASE_URL: undefined,
              TICKET_LANDIA_ALLOWED_ORIGINS: undefined,
            },
          }),
        );
        for (const name of [
          "PH_REACTOR_DATABASE_URL",
          "DATABASE_URL",
          "TICKET_LANDIA_ALLOWED_ORIGINS",
        ]) {
          expect(error.output).toContain(name);
        }
      },
    );

    // AC 02-1
    it(
      "passes ph host check for every host",
      { tags: ["slow"], timeout: 120_000 },
      () => {
        const hosts = [
          "assistant",
          "connect",
          "desktop",
          "dev",
          "switchboard",
          "vetra",
        ];
        for (const host of hosts) {
          const check = spawnSync(
            path.join(projectRoot, "node_modules", ".bin", "ph-cli"),
            ["host", "check", host],
            {
              cwd: projectRoot,
              encoding: "utf8",
            },
          );
          expect(
            `${host}: ${check.status}\n${check.stdout}${check.stderr}`,
          ).toMatch(new RegExp(`^${host}: 0\\n`));
        }
      },
    );

    // AC 17-2
    it("builds the root with pnpm build, and every workspace package with pnpm -r --if-present build", () => {
      for (const args of [["build"], ["-r", "--if-present", "build"]]) {
        const result = spawnSync("pnpm", args, {
          cwd: projectRoot,
          encoding: "utf8",
        });
        expect(
          `pnpm ${args.join(" ")}: ${result.status}\n${result.stderr.slice(-2000)}`,
        ).toMatch(/: 0\n/);
      }
      expect(
        existsSync(
          path.join(projectRoot, "dist", "node", "subgraphs", "index.mjs"),
        ),
      ).toBe(true);
    }, 300_000);
  },
);
