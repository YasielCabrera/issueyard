// Vitest runs files and tests in a random order (vitest.config.ts). When a run
// fails, this reporter prints the seed last, so the order can be replayed.
import type { Reporter, TestRunEndReason, Vitest } from "vitest/node";

export default class SeedReporter implements Reporter {
  #seed: number | undefined;

  onInit(vitest: Vitest) {
    this.#seed = vitest.config.sequence.seed;
  }

  onTestRunEnd(_modules: unknown, _errors: unknown, reason: TestRunEndReason) {
    if (reason === "failed" && this.#seed !== undefined) {
      console.log(
        `\nThe tests ran in a random order with seed ${this.#seed}. Replay it with --sequence.seed=${this.#seed}.`,
      );
    }
  }
}
