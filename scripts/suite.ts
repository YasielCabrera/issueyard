import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isTestFile, listFiles } from "./criteria/files.ts";

// Usage: node scripts/suite.ts <dir> <command...>
// Runs the command when <dir> holds a test file, and succeeds with nothing to run otherwise.
const [dir, command, ...args] = process.argv.slice(2);
if (!dir || !command) {
  console.error("usage: node scripts/suite.ts <dir> <command...>");
  process.exit(2);
}
const hasTests = existsSync(dir) && listFiles(dir, isTestFile).length > 0;
if (!hasTests) {
  console.log(`${dir}: no tests yet, nothing to run`);
} else {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exitCode = result.status ?? 1;
}
