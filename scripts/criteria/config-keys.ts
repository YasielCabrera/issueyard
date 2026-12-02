import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AstNode,
  child,
  identifierName,
  isImportMetaEnv,
  isProcessEnv,
  parse,
  propertyName,
  stringValue,
  walk,
} from "./ast.ts";
import type { CheckResult } from "./check.ts";
import { isCodeFile, isTestFile, listFiles } from "./files.ts";
import { codeSpans, sections, tables } from "./markdown.ts";
import { readSpec } from "./specs.ts";

const VITE_BUILT_INS = new Set(["MODE", "BASE_URL", "PROD", "DEV", "SSR"]);
const ENV_NAME = /^[A-Z][A-Z0-9_]*\*?$/;
const CONFIG_KEY = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

export type ListedKeys = { variables: string[]; configKeys: string[] };

export type KeyRead =
  | { kind: "variable"; name: string; line: number }
  | { kind: "config"; key: string; line: number }
  | { kind: "dynamic"; what: string; line: number };

/** The first-column names of every table under 17 "Configuration keys". */
export function listedKeys(spec17: string): ListedKeys {
  const section = sections(spec17).find(
    (s) => s.level === 2 && s.title === "Configuration keys",
  );
  const listed: ListedKeys = { variables: [], configKeys: [] };
  if (!section) {
    return listed;
  }
  for (const table of tables(section.body)) {
    for (const row of table.rows) {
      for (const name of codeSpans(row.cells[0] ?? "")) {
        if (ENV_NAME.test(name)) {
          listed.variables.push(name);
        } else if (CONFIG_KEY.test(name)) {
          listed.configKeys.push(name);
        }
      }
    }
  }
  return listed;
}

/** The environment variables and `powerhouse.config.json` keys that one file reads. */
export function keyReadsIn(file: string, source: string): KeyRead[] {
  const parsed = parse(file, source);
  const reads: KeyRead[] = [];
  const configNames = new Set<string>();

  walk(parsed.program, (node) => {
    if (node.type !== "ImportDeclaration") {
      return;
    }
    if (
      !stringValue(child(node, "source"))?.endsWith("powerhouse.config.json")
    ) {
      return;
    }
    for (const specifier of node.specifiers as AstNode[]) {
      const local = identifierName(child(specifier, "local"));
      if (local && specifier.type !== "ImportSpecifier") {
        configNames.add(local);
      }
    }
  });

  walk(parsed.program, (node, parent) => {
    const line = parsed.lineAt(node.start);
    if (node.type === "MemberExpression") {
      const object = child(node, "object");
      if (isProcessEnv(object) || isImportMetaEnv(object)) {
        const name = propertyName(node);
        const vite = isImportMetaEnv(object);
        if (name === null) {
          reads.push({
            kind: "dynamic",
            what: "a computed environment variable",
            line,
          });
        } else if (!(vite && VITE_BUILT_INS.has(name))) {
          reads.push({ kind: "variable", name, line });
        }
        return;
      }
      const outermost = !(
        parent?.type === "MemberExpression" && parent.object === node
      );
      if (!outermost) {
        return;
      }
      const path: string[] = [];
      let cursor: AstNode | null = node;
      while (cursor?.type === "MemberExpression") {
        const name = propertyName(cursor);
        if (name === null) {
          path.length = 0;
        } else {
          path.unshift(name);
        }
        cursor = child(cursor, "object");
      }
      const base = identifierName(cursor);
      if (base && configNames.has(base) && path.length > 0) {
        reads.push({ kind: "config", key: path.join("."), line });
      }
    } else if (node.type === "VariableDeclarator") {
      const init = child(node, "init");
      const id = child(node, "id");
      if (
        !(isProcessEnv(init) || isImportMetaEnv(init)) ||
        id?.type !== "ObjectPattern"
      ) {
        return;
      }
      for (const property of id.properties as AstNode[]) {
        const key = child(property, "key");
        const name = property.computed ? stringValue(key) : identifierName(key);
        if (property.type === "RestElement" || name === null) {
          reads.push({
            kind: "dynamic",
            what: "a rest or computed destructuring of the environment",
            line,
          });
        } else {
          reads.push({ kind: "variable", name, line });
        }
      }
    }
  });
  return reads;
}

export function isListed(read: KeyRead, listed: ListedKeys): boolean {
  if (read.kind === "variable") {
    return listed.variables.some((name) =>
      name.endsWith("*")
        ? read.name.startsWith(name.slice(0, -1))
        : read.name === name,
    );
  }
  if (read.kind === "config") {
    return listed.configKeys.some(
      (key) =>
        read.key === key ||
        read.key.startsWith(`${key}.`) ||
        key.startsWith(`${read.key}.`),
    );
  }
  return false;
}

/**
 * Product code: every code file except tests, `tests/`, `scripts/`,
 * `spikes/` and tool configuration (`*.config.ts`).
 */
export function isProductCode(path: string): boolean {
  return (
    isCodeFile(path) &&
    !isTestFile(path) &&
    !/^(tests|scripts|spikes)\//.test(path) &&
    !/\.config\.[cm]?[jt]s$/.test(path)
  );
}

export function checkConfigKeys(root: string): CheckResult {
  const result: CheckResult = {
    name: "Configuration keys",
    failures: [],
    notes: [],
  };
  const spec = readSpec(root, "17");
  if (!spec) {
    result.failures.push(
      "docs/specs has no spec 17, which lists the configuration keys",
    );
    return result;
  }
  const listed = listedKeys(spec.text);
  if (listed.variables.length === 0) {
    result.failures.push(
      `${spec.file}: found no tables under "Configuration keys"`,
    );
    return result;
  }
  const files = listFiles(root, isProductCode);
  for (const file of files) {
    for (const read of keyReadsIn(
      file,
      readFileSync(join(root, file), "utf8"),
    )) {
      if (isListed(read, listed)) {
        continue;
      }
      const what =
        read.kind === "variable"
          ? `reads the environment variable ${read.name}`
          : read.kind === "config"
            ? `reads the powerhouse.config.json key ${read.key}`
            : `reads ${read.what}, which can't be checked`;
      result.failures.push(
        `${file}:${read.line}: ${what}; add it to a table under "Configuration keys" in ${spec.file}, or stop reading it`,
      );
    }
  }
  result.notes.push(
    `${files.length} code files checked against ${listed.variables.length} variables and ${listed.configKeys.length} config keys`,
  );
  return result;
}
