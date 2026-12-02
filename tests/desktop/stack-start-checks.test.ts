// ci: needs the build
// What a start reads, and what makes it fail. The desktop host in CI mode,
// started for real; stack-helpers.ts says how to run it.
import { mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { freshDataDir, projectRoot, startDesktopStack } from "./stack.ts";
import {
  switchboardPort,
  ports,
  START,
  reachable,
  expectStartFailure,
  specReactorBlock,
  stackTests,
  useBuild,
} from "./stack-helpers.ts";

describe.skipIf(!stackTests)("the desktop host in CI mode", () => {
  useBuild();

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
        await expect(reachable("127.0.0.1", switchboardPort + 1)).resolves.toBe(
          false,
        );
      } finally {
        for (const socket of held) {
          socket.destroy();
        }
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
});
