// ci: needs the build
// The second start of an unclaimed install. The desktop host in CI mode,
// started for real; stack-helpers.ts says how to run it.
import { rmSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { freshDataDir, startDesktopStack } from "./stack.ts";
import { ports, START, stackTests, useBuild } from "./stack-helpers.ts";

describe.skipIf(!stackTests)("the desktop host in CI mode", () => {
  useBuild();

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
});
