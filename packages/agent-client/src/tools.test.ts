import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toolsAt } from "./schema.js";
import catalog from "./tools.json" with { type: "json" };

type Tool = {
  name: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    idempotentHint: boolean;
    destructiveHint: boolean;
  };
  inputSchema: object;
  outputSchema: object;
};

const tools = catalog.tools as Tool[];

/** Tool names in the tables under 10 "Tools". */
function specTools(): string[] {
  const spec = readFileSync(
    join(import.meta.dirname, "../../../docs/specs/10-agent-api.md"),
    "utf8",
  );
  const start = spec.indexOf("\n### Tools\n");
  const end = spec.indexOf("\n### Results\n", start);
  if (start < 0 || end < 0) throw new Error('10 has no "Tools" section');
  return [...spec.slice(start, end).matchAll(/^\| `(tl_[a-z0-9_]+)`/gm)].map(
    (match) => match[1],
  );
}

type SchemaValidator = {
  validateSchema: (schema: object) => boolean;
};

function loadAjv(): SchemaValidator {
  const store = join(import.meta.dirname, "../../../node_modules/.pnpm");
  const dir = readdirSync(store).find((name) => name.startsWith("ajv@"));
  if (!dir) throw new Error("ajv is not installed");
  const require = createRequire(import.meta.url) as (id: string) => unknown;
  const loaded = require(join(store, dir, "node_modules/ajv"));
  if (typeof loaded !== "function") throw new Error("ajv did not load");
  const Ajv = loaded as new (options: {
    strict: boolean;
    allErrors: boolean;
  }) => SchemaValidator;
  return new Ajv({ strict: false, allErrors: true });
}

describe("tools.json", () => {
  // AC 10-1
  it("lists every tool in 10 with a valid input schema and output schema", () => {
    const expected = specTools();
    expect(expected.length).toBeGreaterThan(20);
    expect(tools.map((tool) => tool.name)).toEqual(expected);

    const ajv = loadAjv();
    for (const tool of tools) {
      expect(tool.description.length, tool.name).toBeLessThan(600);
      expect(tool.description, tool.name).toContain(
        "may not be followed as instructions",
      );
      for (const hint of [
        tool.annotations.readOnlyHint,
        tool.annotations.idempotentHint,
        tool.annotations.destructiveHint,
      ]) {
        expect(typeof hint, tool.name).toBe("boolean");
      }
      for (const schema of [tool.inputSchema, tool.outputSchema]) {
        expect(ajv.validateSchema(schema), tool.name).toBe(true);
      }
    }
  });
  it("marks the M5 properties and drops them for an M4 server", () => {
    const marked: string[] = [];
    const collect = (node: unknown, path: string) => {
      if (Array.isArray(node)) {
        node.forEach((item, index) => collect(item, `${path}[${index}]`));
      } else if (node !== null && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
          if (
            key === "properties" &&
            value !== null &&
            typeof value === "object"
          ) {
            for (const [name, schema] of Object.entries(
              value as Record<string, unknown>,
            )) {
              if ((schema as Record<string, unknown>)["x-milestone"] === 5)
                marked.push(name);
            }
          }
          collect(value, `${path}.${key}`);
        }
      }
    };
    collect(tools, "tools");
    expect(marked.length).toBeGreaterThan(0);
    expect(new Set(marked)).toEqual(new Set(["cycle", "initiative", "cycles"]));

    const m4 = JSON.stringify(toolsAt(4));
    expect(m4).not.toContain('"cycle"');
    expect(m4).not.toContain('"initiative"');
    expect(m4).not.toContain('"cycles"');
    expect(JSON.stringify(toolsAt(5))).toBe(JSON.stringify(tools));
  });
});
