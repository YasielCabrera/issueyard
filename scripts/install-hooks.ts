// Runs on every `pnpm install` (the `prepare` script) so a checkout always has
// the hooks of hk.pkl. hk is not an npm package; without it the install fails
// and says how to get it. CI runs the same checks itself and has no hooks.
import { spawnSync } from "node:child_process";

if (process.env.CI) {
  process.exit(0);
}

const install = spawnSync("hk", ["install"], { stdio: "inherit" });
if (install.error || install.status !== 0) {
  console.error(
    [
      "",
      "The git hooks are not installed: hk 2.15.0 or later must be on PATH.",
      "Install it once with one of:",
      "  mise use -g hk@2.15.0",
      "  brew install hk",
      "  cargo install hk --locked",
      "then run `pnpm install` again.",
    ].join("\n"),
  );
  process.exit(1);
}
