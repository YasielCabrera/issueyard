import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A fake MCP client executable (`claude`, `codex`) in `dir`: it appends its
 * arguments to `<dir>/<name>.log`, one call per line, and exits 1 for
 * `mcp add` when `<dir>/<name>.fail` exists.
 */
export function fakeClient(dir: string, name: string): () => string[][] {
  const log = join(dir, `${name}.log`);
  const script = join(dir, name);
  writeFileSync(
    script,
    `#!/bin/sh
${JSON.stringify(process.execPath)} -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)) + "\\n")' ${JSON.stringify(log)} "$@"
if [ "$2" = add ] && [ -e ${JSON.stringify(`${script}.fail`)} ]; then echo "add refused" >&2; exit 1; fi
`,
  );
  chmodSync(script, 0o755);
  return () => {
    try {
      return readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    } catch {
      return [];
    }
  };
}
