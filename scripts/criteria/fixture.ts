import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Spec 17 with only the configuration-key tables, which the job reads. */
export const CONVENTIONS_SPEC = `# Engineering conventions

## Configuration keys

### Our keys

| Key | Shape |
|---|---|
| \`TICKET_LANDIA_SWITCHBOARD_PORT\` | integer |
| \`MILESTONE\` (CI configuration) | integer |

### Powerhouse variables

| Variables | Owner |
|---|---|
| \`PH_USER_DATA_DIR\`, \`LOG_LEVEL\` | 15 |
| \`OTEL_*\` | 15 |

### Keys in files

| Key | File |
|---|---|
| \`connect.reactor.featureFlags\` (\`documentDecisions\`) | \`powerhouse.config.json\` |
| \`reactor.port\` | \`powerhouse.config.json\` |
`;

export const CI_CONFIG = (milestone: number) => `name: CI
env:
  MILESTONE: ${milestone}
jobs: {}
`;

/** A throwaway repository with the given files, removed after the test. */
export function makeRepo(files: Record<string, string>): {
  root: string;
  cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), "criteria-fixture-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return {
    root,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** A test id comment, assembled so this file's own source names no criterion. */
export function testId(id: string): string {
  return ["//", "AC", id].join(" ");
}
