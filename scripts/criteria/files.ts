import { readdirSync } from "node:fs";
import { join } from "node:path";

// The generated Tauri shell stages a copy of the project, tests included.
const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  ".ph",
  ".git",
  "coverage",
]);
const SKIPPED_PATHS = new Set(["hosts/desktop/tauri-shell"]);

const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// Playwright suites are *.e2e.ts, so Vitest leaves them alone.
const TEST_FILE = /\.(?:test|spec|e2e)\.(?:[cm]?[jt]s|[jt]sx)$/;

export function isCodeFile(path: string): boolean {
  return CODE_FILE.test(path) && !path.endsWith(".d.ts");
}

export function isTestFile(path: string): boolean {
  return TEST_FILE.test(path);
}

export function listFiles(
  root: string,
  keep: (path: string) => boolean,
): string[] {
  const found: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !SKIPPED_PATHS.has(path)) {
          visit(path);
        }
      } else if (entry.isFile() && keep(path)) {
        found.push(path);
      }
    }
  };
  visit("");
  return found.sort();
}

export function topLevelDirs(root: string): Set<string> {
  return new Set(
    readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !SKIPPED_DIRS.has(entry.name))
      .map((entry) => entry.name),
  );
}
