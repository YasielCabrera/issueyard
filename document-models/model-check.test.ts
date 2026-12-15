// 03 criterion 1: the code-first models pass `ph model check`, the check
// Powerhouse runs on every model as it is built, and what they declare
// covers the project scalars, the enums of 03 "Shared types" and a
// placeholder initial value for each state.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const run = promisify(execFile);

/** The models ph model check loads, by document type. */
const MODELS = [
  "issueyard/account",
  "issueyard/dashboard",
  "issueyard/initiative",
  "issueyard/plan",
  "issueyard/project",
  "issueyard/issue",
  "issueyard/view",
  "issueyard/workspace",
];

/**
 * Shared enums whose models arrive later. Each leaves this list when its
 * model is declared. PlanStatus and ReviewStatus left with the plan model,
 * InitiativeStatus with the initiative model.
 */
const LATER_ENUMS: Record<string, string> = {};

type Diagnostic = { code: string; message: string };
type Specification = {
  scalars: { name: string; implementation: string }[];
  types: { kind: string; name: string; values?: { name: string }[] }[];
  state: { global: { initialValue: unknown } };
};

/** Runs ph-cli and parses its one JSON report; a non-zero exit still reports. */
async function ph(...args: string[]): Promise<Record<string, unknown>> {
  const result = await run("pnpm", ["exec", "ph-cli", ...args, "--json"], {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
  }).catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? "" }));
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

function sharedEnums(): Map<string, string[]> {
  const spec = readFileSync(
    join(ROOT, "docs/specs/03-domain-model.md"),
    "utf8",
  );
  const block = spec.slice(
    spec.indexOf("## Shared types"),
    spec.indexOf("## Workspace"),
  );
  return new Map(
    [...block.matchAll(/enum (\w+) \{([^}]*)\}/g)].map((match) => [
      match[1],
      match[2].trim().split(/\s+/),
    ]),
  );
}

let check: Record<string, unknown>;
const specifications = new Map<string, Specification>();

beforeAll(async () => {
  check = await ph("model", "check");
  for (const type of MODELS) {
    const inspected = await ph("model", "inspect", `${type}@1`);
    const definition = inspected.definition as {
      specifications: Specification[];
    };
    specifications.set(type, definition.specifications[0]);
  }
}, 180_000);

describe("ph model check", () => {
  // AC 03-1
  it("passes every model, with no diagnostic", () => {
    expect(check.diagnostics as Diagnostic[]).toEqual([]);
    expect(check.status).toBe("ok");
    const checked = (
      check.definitions as { kind: string; key: string; version?: number }[]
    )
      .filter((definition) => definition.kind === "document-model")
      .map((definition) => `${definition.key}@${definition.version}`)
      .sort();
    expect(checked).toEqual(
      [
        ...MODELS.map((type) => `${type}@1`),
        "issueyard/account@2",
        "issueyard/account@3",
        "issueyard/issue@2",
      ].sort(),
    );
  });

  // AC 03-1
  it("declares JSONText and CalendarDate as the package's own scalars", () => {
    const declared = new Map<string, string>();
    for (const specification of specifications.values())
      for (const scalar of specification.scalars)
        declared.set(scalar.name, scalar.implementation);
    expect(declared.get("JSONText")).toBe("package#JSONText");
    expect(declared.get("CalendarDate")).toBe("package#CalendarDate");
  });

  // AC 03-1
  it("declares every enum of Shared types with the values 03 gives it", () => {
    const declared = new Map<string, string[]>();
    for (const specification of specifications.values())
      for (const type of specification.types)
        if (type.kind === "enum")
          declared.set(
            type.name,
            (type.values ?? []).map((v) => v.name),
          );
    const shared = sharedEnums();
    expect(shared.size).toBeGreaterThan(20);
    for (const [name, values] of shared) {
      if (name in LATER_ENUMS) {
        expect(
          declared.has(name),
          `${name} waits for ${LATER_ENUMS[name]}`,
        ).toBe(false);
        continue;
      }
      expect(declared.get(name), name).toEqual(values);
    }
  });

  // AC 03-1
  it("gives each model a placeholder initial value for its global state", () => {
    for (const [type, specification] of specifications) {
      const initial = specification.state.global.initialValue;
      expect(initial, type).toBeTypeOf("object");
      expect(initial, type).not.toBeNull();
    }
  });
});
