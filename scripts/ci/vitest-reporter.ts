// A Vitest reporter for the CI shards (scripts/ci/run-shard.ts): writes, to
// the file CI_VITEST_REPORT names, each test file the run loaded, whether any
// of its tests ran (passed or failed, not skipped), its time with the
// environment, imports and hooks, and the time of each test.
import { writeFileSync } from "node:fs";
import { relative } from "node:path";
import type { Reporter, TestModule } from "vitest/node";

export type FileReport = {
  ran: boolean;
  seconds: number;
  tests: Record<string, number>;
};

const seconds = (ms: number) => Math.round(ms / 100) / 10;

export default class ShardReporter implements Reporter {
  #files: Record<string, FileReport> = {};

  onTestModuleEnd(module: TestModule) {
    const d = module.diagnostic();
    const tests: Record<string, number> = {};
    let ran = false;
    for (const test of module.children.allTests()) {
      const state = test.result().state;
      if (state === "passed" || state === "failed") {
        ran = true;
      }
      tests[test.fullName] = seconds(test.diagnostic()?.duration ?? 0);
    }
    this.#files[relative(process.cwd(), module.moduleId)] = {
      ran,
      seconds: seconds(
        d.environmentSetupDuration +
          d.prepareDuration +
          d.collectDuration +
          d.setupDuration +
          d.duration,
      ),
      tests,
    };
  }

  onTestRunEnd() {
    const out = process.env.CI_VITEST_REPORT;
    if (out) {
      writeFileSync(out, `${JSON.stringify(this.#files, null, 2)}\n`);
    }
  }
}
