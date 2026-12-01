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

describe.skipIf(!process.env.TICKET_LANDIA_STACK_TESTS)(
  "the desktop host in CI mode",
  () => {
    beforeAll(() => {
      buildDesktopStack();
    }, 600_000);

    describe("a fresh install", () => {
      let stack: DesktopStack | undefined;
      const running = (): DesktopStack => {
        if (!stack) throw new Error("the stack did not start");
        return stack;
      };
      beforeAll(async () => {
        stack = await startDesktopStack(ports);
      }, START);
      afterAll(async () => {
        if (!stack) return;
        await running().stop();
        expect(running().log()).toContain(
          "[switchboard][reactor] Shutdown complete",
        );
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
        expect(log).toContain(
          "Reactor feature flags enabled: documentDecisions, authEnforcement, authGroups, authConditions",
        );
        expect(log).toContain("policy: DOCUMENT_PERMISSIONS");
        expect(log).toContain(
          "anonymous callers are rejected with a 401 before any subgraph, except on /health, /ready, /graphql/ticket-landia-public",
        );
        expect(log).toMatch(
          /composition: 3 plugin\(s\) in order — ticket-landia-bootstrap, switchboard-attachments, switchboard-privacy/,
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

      // The rest of spec 16 criterion 8: signing in as the Renown double's test identity is the second
      // agent's part of the bootstrap lane.
      it.todo("signs in as a test identity from the Renown double");

      // Spec 15 criterion 3 needs a real Renown token: claim from the Connect origin, see
      // the address become the only admin at once, and INSTALL_CLAIMED for a
      // second address. The handler's logic is covered in
      // subgraphs/ticket-landia/bootstrap-claim.test.ts.
      it.todo("claims the install with the Renown double's token");
    });

    it(
      "reuses its secrets at the next start and keeps the install unclaimed",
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
      2 * START,
    );

    it(
      "makes the install record's address the admin at start",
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
      START,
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
        });
        try {
          expect(host.log()).toMatch(
            /composition: 2 plugin\(s\) in order — switchboard-attachments, switchboard-privacy\n/,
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
      START,
    );

    // AC 02-1
    it("passes ph host check for every host", () => {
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
    }, 120_000);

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
