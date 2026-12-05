/**
 * Freezes every released model version (03 "Schema evolution"). A version is
 * released once it is listed in `released-versions.json`: per model and
 * version, a hash of its state schema and of each operation's input schema.
 * `released-versions.test.ts` fails when a listed version no longer matches,
 * so a change to a shipped shape needs a new version and an `upgrades/`
 * transition (docs: 02-document-models/07-add-a-version.md).
 *
 * Add the entry for a new version, or for a model with no entry yet:
 *   node --import ./tests/harness/register-native-ts.mjs document-models/released-versions.ts --write
 * `--write` only adds entries. Changing or deleting one is a decision to edit
 * the JSON by hand, in a commit that says why.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as models from "./index.js";

export type ReleasedVersions = Record<string, Record<string, string>>;

export const RELEASED_FILE = join(
  import.meta.dirname,
  "released-versions.json",
);

type Definition = {
  specifications: {
    version: number;
    types: unknown;
    state: unknown;
    modules: {
      key: string;
      operations: {
        key: string;
        actionType: string;
        scope: string;
        input: unknown;
      }[];
    }[];
  }[];
};

export type ModelVersion = {
  documentType: string;
  name: string;
  version: number;
  definition: Definition;
};

/** Descriptions and initial values change without breaking a stored document. */
const IGNORED = new Set(["description", "initialValue"]);

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !IGNORED.has(key))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

export function fingerprint({ definition, version }: ModelVersion): string {
  const spec = definition.specifications.find((s) => s.version === version);
  if (!spec) throw new Error(`The definition has no version ${version}`);
  const surface = {
    types: spec.types,
    state: spec.state,
    operations: spec.modules.flatMap((module) =>
      module.operations.map((operation) => ({
        module: module.key,
        key: operation.key,
        actionType: operation.actionType,
        scope: operation.scope,
        input: operation.input,
      })),
    ),
  };
  return createHash("sha256")
    .update(JSON.stringify(canonical(surface)))
    .digest("hex");
}

/** Every ticket-landia model version the package exports, newest last. */
export function currentVersions(): ModelVersion[] {
  const found: ModelVersion[] = [];
  for (const [exported, value] of Object.entries(models)) {
    if (!/V\d+$/.test(exported)) continue;
    const module = value as {
      version?: number;
      definition?: Definition;
      documentModel?: { global: { id: string; name: string } };
    };
    const model = module.documentModel?.global;
    if (!model?.id.startsWith("ticket-landia/")) continue;
    found.push({
      documentType: model.id,
      name: model.name,
      version: module.version!,
      definition: module.definition!,
    });
  }
  return found.sort(
    (a, b) =>
      a.documentType.localeCompare(b.documentType) || a.version - b.version,
  );
}

export function readReleased(): ReleasedVersions {
  return JSON.parse(readFileSync(RELEASED_FILE, "utf8")) as ReleasedVersions;
}

/** The released entries plus any version not yet listed; changed ones are kept. */
export function withNewVersions(
  released: ReleasedVersions,
  current: ModelVersion[],
): ReleasedVersions {
  const next: ReleasedVersions = structuredClone(released);
  for (const model of current) {
    const versions = (next[model.documentType] ??= {});
    versions[String(model.version)] ??= fingerprint(model);
  }
  return Object.fromEntries(
    Object.entries(next)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([type, versions]) => [type, versions]),
  );
}

if (import.meta.main && process.argv.includes("--write")) {
  let released: ReleasedVersions = {};
  try {
    released = readReleased();
  } catch {
    // First run: nothing is released yet.
  }
  const next = withNewVersions(released, currentVersions());
  writeFileSync(RELEASED_FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Wrote ${RELEASED_FILE}`);
}
