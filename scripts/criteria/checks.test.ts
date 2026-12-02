import { afterEach, describe, expect, it } from "vitest";
import { checkConfigKeys } from "./config-keys.ts";
import { checkErrorCatalog, ERRORS_JSON } from "./error-catalog.ts";
import { CONVENTIONS_SPEC, makeRepo } from "./fixture.ts";
import { checkImportBoundaries } from "./import-boundaries.ts";
import { checkJsxLiterals } from "./jsx-literals.ts";

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) {
    cleanup();
  }
  cleanups = [];
});

function repo(files: Record<string, string>): string {
  const made = makeRepo(files);
  cleanups.push(made.cleanup);
  return made.root;
}

describe("JSX literals", () => {
  // AC 17-4
  it("fails on a .tsx file outside ui/strings/ with a JSX string literal longer than one character", () => {
    const root = repo({
      "ui/screens/board.tsx": [
        "export const A = () => (",
        '  <div title={open ? "Close" : "Open"}>',
        "    Board",
        '    {"Tickets"}',
        '    <input placeholder="Search" alt="x" aria-label={`Find`} className="flex" />',
        "  </div>",
        ");",
      ].join("\n"),
      "ui/strings/en.tsx": "export const S = () => <b>Allowed here</b>;",
      "ui/screens/board.test.tsx": "it('x', () => <b>Allowed in a test</b>);",
    });
    expect(checkJsxLiterals(root).failures).toEqual([
      expect.stringMatching(/^ui\/screens\/board\.tsx:2: title="Close"/),
      expect.stringMatching(/^ui\/screens\/board\.tsx:2: title="Open"/),
      expect.stringMatching(/^ui\/screens\/board\.tsx:3: JSX text "Board"/),
      expect.stringMatching(
        /^ui\/screens\/board\.tsx:4: JSX string literal "Tickets"/,
      ),
      expect.stringMatching(/^ui\/screens\/board\.tsx:5: placeholder="Search"/),
      expect.stringMatching(/^ui\/screens\/board\.tsx:5: aria-label="Find"/),
    ]);
  });

  it("passes keyed strings and one-character text", () => {
    const root = repo({
      "ui/screens/board.tsx":
        "export const A = () => <div title={t.board.title}>{t.board.heading} · {count}</div>;",
    });
    expect(checkJsxLiterals(root).failures).toEqual([]);
  });
});

describe("configuration keys", () => {
  const spec = { "docs/specs/17-conventions.md": CONVENTIONS_SPEC };

  // AC 17-7
  it("fails on an environment variable or config key the code reads that the tables don't list", () => {
    const root = repo({
      ...spec,
      "processors/sync/index.ts": [
        'import config from "../../powerhouse.config.json" with { type: "json" };',
        "const port = process.env.TICKET_LANDIA_SWITCHBOARD_PORT ?? config.reactor.port;",
        'const level = process.env["LOG_LEVEL"] ?? process.env.OTEL_EXPORTER;',
        "const flag = config.connect?.reactor?.featureFlags?.documentDecisions;",
        "const secret = process.env.TICKET_LANDIA_SECRET;",
        "const { TOKEN } = process.env;",
        "const mode = import.meta.env.MODE + import.meta.env.VITE_API;",
        "const drives = config.connect.drives.sections;",
        "const any = process.env[name];",
      ].join("\n"),
      "scripts/seed/seed.ts": "const seed = process.env.SEED;",
      "processors/sync/sync.test.ts": "const ci = process.env.CI;",
    });
    expect(checkConfigKeys(root).failures).toEqual([
      expect.stringMatching(
        /^processors\/sync\/index\.ts:5: reads the environment variable TICKET_LANDIA_SECRET;/,
      ),
      expect.stringMatching(
        /^processors\/sync\/index\.ts:6: reads the environment variable TOKEN;/,
      ),
      expect.stringMatching(
        /^processors\/sync\/index\.ts:7: reads the environment variable VITE_API;/,
      ),
      expect.stringMatching(
        /^processors\/sync\/index\.ts:8: reads the powerhouse.config.json key connect.drives.sections;/,
      ),
      expect.stringMatching(
        /^processors\/sync\/index\.ts:9: reads a computed environment variable/,
      ),
    ]);
  });

  it("fails when spec 17 has no configuration-key tables", () => {
    const root = repo({ "docs/specs/17-conventions.md": "# Conventions\n" });
    expect(checkConfigKeys(root).failures).toEqual([
      expect.stringContaining('found no tables under "Configuration keys"'),
    ]);
  });
});

describe("import boundaries", () => {
  // AC 17-9
  it("fails on document-models/ importing ui/, processors/ or subgraphs/, and on packages/ importing the root", () => {
    const root = repo({
      "document-models/ticket/v1/reducer.ts": [
        'import { a } from "../../../ui/strings/en.ts";',
        'import { b } from "processors/allocator";',
        'export { c } from "../../../subgraphs/ticket-landia/schema.ts";',
        'import { d } from "../../../scalars/json-text/index.ts";',
        'import { e } from "@ticket-landia/filters";',
        'import { f } from "document-model";',
      ].join("\n"),
      "packages/filters/src/index.ts": [
        'import { g } from "../../../document-models/ticket/index.ts";',
        'import { h } from "ticket-landia/document-models";',
        'import { i } from "@ticket-landia/activity";',
        'import { j } from "../../activity/src/index.ts";',
      ].join("\n"),
    });
    expect(checkImportBoundaries(root).failures).toEqual([
      expect.stringMatching(
        /^document-models\/ticket\/v1\/reducer\.ts:1: imports "..\/..\/..\/ui\/strings\/en.ts"/,
      ),
      expect.stringMatching(
        /^document-models\/ticket\/v1\/reducer\.ts:2: imports "processors\/allocator"/,
      ),
      expect.stringMatching(
        /^document-models\/ticket\/v1\/reducer\.ts:3: imports "..\/..\/..\/subgraphs/,
      ),
      expect.stringMatching(
        /^packages\/filters\/src\/index\.ts:1: imports .*never import the root/,
      ),
      expect.stringMatching(
        /^packages\/filters\/src\/index\.ts:2: imports .*never import the root/,
      ),
    ]);
  });

  it("applies the May import from column to the other folders", () => {
    const root = repo({
      "processors/github-sync/push.ts": [
        'import { reserveKey } from "../allocator/index.ts";',
        'import { sweep } from "../allocator/sweep.ts";',
        'import { t } from "../../ui/strings/en.ts";',
      ].join("\n"),
      "ui/screens/board.tsx":
        'import { x } from "../../processors/allocator/index.ts";',
      "editors/workspace-app/editor.tsx":
        'import { y } from "document-models/ticket";',
      "editors/ticket/editor.tsx":
        'import { y } from "document-models/ticket";',
      "tests/sync/spike.test.ts":
        'import { z } from "../../spikes/q18/model.ts";',
      "scripts/seed/spike.ts": 'import { z } from "../../spikes/q18/model.ts";',
      "spikes/q17/run.ts": 'import { z } from "../q18/model.ts";',
      "hosts/desktop/host.js": [
        'import config from "../../powerhouse.config.json" with { type: "json" };',
        'import connect from "../connect/host.js";',
        'import { fs } from "node:fs";',
        "export default { port: process.env.PORT };",
      ].join("\n"),
      "hosts/desktop/plugins/bootstrap.js":
        'process.env.TICKET_LANDIA_DESKTOP = "1";',
    });
    expect(checkImportBoundaries(root).failures).toEqual([
      expect.stringMatching(
        /^editors\/workspace-app\/editor\.tsx:1: .*may import only ui\//,
      ),
      expect.stringMatching(/^hosts\/desktop\/host\.js:3: imports "node:fs"/),
      expect.stringMatching(/^hosts\/desktop\/host\.js:4: reads process/),
      expect.stringMatching(
        /^processors\/github-sync\/push\.ts:2: .*only through the functions its index module exports/,
      ),
      expect.stringMatching(
        /^processors\/github-sync\/push\.ts:3: imports "..\/..\/ui/,
      ),
      expect.stringMatching(
        /^scripts\/seed\/spike\.ts:1: .*nothing but a test imports a spike/,
      ),
      expect.stringMatching(
        /^ui\/screens\/board\.tsx:1: .*ui\/ may import document-models\//,
      ),
    ]);
  });
});

describe("error catalog", () => {
  const specs = {
    "docs/specs/05-tickets.md": [
      "## Operation inputs and errors",
      "",
      "| Operation | Input | Errors |",
      "|---|---|---|",
      "| `SET_TITLE` | `title` | `TitleInvalid` |",
      "| `SET_DESCRIPTION` | `description` | `StaleRevision` |",
      "| `LINK_ISSUE` | x | `AlreadyLinked` (tracked), `InvalidInput` (`REMOTE` without `revisionId`) |",
    ].join("\n"),
    "docs/specs/18-index-api.md": [
      "## Errors",
      "",
      "| Code | When |",
      "|---|---|",
      "| `NOT_FOUND` | missing |",
    ].join("\n"),
    "docs/specs/10-agent-api.md": [
      "### Errors",
      "",
      "| Code | When |",
      "|---|---|",
      "| `stale_revision` | old |",
    ].join("\n"),
  };
  const catalog = (codes: object[]) => ({
    [ERRORS_JSON]: JSON.stringify(codes),
  });
  const complete = [
    { code: "TITLE_INVALID" },
    { code: "ALREADY_LINKED" },
    { code: "INVALID_INPUT" },
    { code: "NOT_FOUND" },
    { code: "STALE_REVISION", mcp: "stale_revision" },
  ];

  it("waits for errors.json until M1, then requires it", () => {
    const root = repo(specs);
    expect(checkErrorCatalog(root, 0).failures).toEqual([]);
    expect(checkErrorCatalog(root, 0).notes).toEqual([
      expect.stringContaining("required from M1"),
    ]);
    expect(checkErrorCatalog(root, 1).failures).toEqual([
      expect.stringContaining("doesn't exist"),
    ]);
  });

  it("passes when the spec tables and errors.json name the same errors", () => {
    expect(
      checkErrorCatalog(repo({ ...specs, ...catalog(complete) }), 0).failures,
    ).toEqual([]);
  });

  it("fails on an error in a spec table and not in errors.json, and the reverse", () => {
    const root = repo({
      ...specs,
      ...catalog([
        ...complete.filter((e) => e.code !== "ALREADY_LINKED"),
        { code: "GONE", mcp: "gone" },
      ]),
    });
    expect(checkErrorCatalog(root, 1).failures).toEqual([
      expect.stringContaining("ALREADY_LINKED is in a spec table and not in"),
      expect.stringContaining(
        "GONE is in the catalog and no spec table names it",
      ),
      expect.stringContaining("maps to the MCP code gone"),
    ]);
  });
});
