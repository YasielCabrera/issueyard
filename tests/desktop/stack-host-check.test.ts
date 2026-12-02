// ci: needs the build
// `ph host check` for every host. The desktop host in CI mode, started for
// real; stack-helpers.ts says how to run it.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectRoot } from "./stack.ts";
import { stackTests, useBuild } from "./stack-helpers.ts";

describe.skipIf(!stackTests)("the desktop host in CI mode", () => {
  useBuild();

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
});
