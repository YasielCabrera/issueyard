/** @module-tag slow */
// AC 16-1
// `pnpm test` runs the unit, api and sync layers in under 10 minutes. This
// test times a real `pnpm test` in a child process, slow tests included. It
// is excluded from that child, and from every run without
// TICKET_LANDIA_SUITE_DURATION, so it never times a run that contains it:
// `pnpm test:duration` runs it, in the `slow` job.
//
// The product owner accepted on 2026-12-08 that the suite may run over 10
// minutes until the tuning pass meets 16-1: over the limit, the test warns
// with the time and the slowest files. TICKET_LANDIA_ENFORCE_SUITE_BUDGET=1
// makes the limit fail it again.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const LIMIT_MS = 10 * 60_000;
const ENFORCED = process.env.TICKET_LANDIA_ENFORCE_SUITE_BUDGET === "1";

type Report = {
  success: boolean;
  numTotalTests: number;
  numFailedTests: number;
  testResults: { name: string; startTime: number; endTime: number }[];
};

it(
  "pnpm test finishes in under 10 minutes",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "suite-duration-"));
    const output = join(dir, "report.json");
    // The child is a plain `pnpm test`: none of this run's Vitest variables,
    // and slow tests included.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) =>
          !name.startsWith("VITEST") &&
          name !== "TICKET_LANDIA_SUITE_DURATION" &&
          name !== "TICKET_LANDIA_SKIP_SLOW",
      ),
    );
    const started = performance.now();
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(
        "pnpm",
        [
          "test",
          "--reporter=dot",
          "--reporter=json",
          `--outputFile.json=${output}`,
        ],
        { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] },
      );
      child.on("error", reject);
      child.on("exit", resolve);
    });
    const elapsed = performance.now() - started;
    const report = JSON.parse(readFileSync(output, "utf8")) as Report;
    rmSync(dir, { recursive: true, force: true });
    const slowest = report.testResults
      .map((file) => ({
        file: file.name.replace(`${ROOT}/`, ""),
        s: (file.endTime - file.startTime) / 1000,
      }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 15);
    console.log(
      `pnpm test: ${(elapsed / 1000).toFixed(0)} s, ${report.numTotalTests} tests, ${report.testResults.length} files. Slowest files:\n${slowest.map((f) => `  ${f.s.toFixed(1)} s  ${f.file}`).join("\n")}`,
    );
    expect(code, "pnpm test failed").toBe(0);
    expect(report.numFailedTests).toBe(0);
    if (ENFORCED) expect(elapsed).toBeLessThan(LIMIT_MS);
    else if (elapsed >= LIMIT_MS)
      console.log(
        `::warning::pnpm test took ${(elapsed / 60_000).toFixed(1)} minutes, over the 10 of 16-1.`,
      );
  },
  // Long enough to finish and report a run over the limit.
  45 * 60_000,
);
