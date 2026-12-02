// ci: needs the build
// The other hosts, and the package build. The desktop host in CI mode, started
// for real; stack-helpers.ts says how to run it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectRoot, startPhRun } from "./stack.ts";
import {
  switchboardPort,
  START,
  stackTests,
  useBuild,
} from "./stack-helpers.ts";

describe.skipIf(!stackTests)("the desktop host in CI mode", () => {
  useBuild();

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
          /composition: 4 plugin\(s\) in order — switchboard-attachments, switchboard-privacy, ticket-landia-reactor-writes, ticket-landia-protect-drives\n/,
        );
        const claim = await fetch(`${url}/api/ticket-landia/bootstrap/claim`, {
          method: "POST",
        });
        expect(claim.status).toBe(404);
      } finally {
        await host.stop();
      }
    },
    START,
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
});
