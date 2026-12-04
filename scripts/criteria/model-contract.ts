import {
  Kind,
  parse,
  print,
  type DefinitionNode,
  type EnumTypeDefinitionNode,
  type InputObjectTypeDefinitionNode,
  type ObjectTypeDefinitionNode,
} from "graphql";
import { codeSpans, proseLines, tables } from "./markdown.ts";

/**
 * What a model's code declares, read from its stored definition: the SDL of
 * its global state and, per operation, its action type, input SDL and errors.
 */
export type ModelContract = {
  name: string;
  stateSdl: string;
  operations: { type: string; inputSdl: string; errors: string[] }[];
};

/**
 * Operations that 03 lists on a model and that arrive with a later milestone
 * (03 "Milestones" convention). A listed operation must be absent from the
 * code until its milestone, and leaves this list when it is declared.
 */
export const LATER: Record<string, Record<string, number>> = {
  Workspace: {
    SET_MEMBER_GITHUB: 3,
    ADD_GITHUB_CONNECTION: 3,
    REMOVE_GITHUB_CONNECTION: 3,
  },
  Project: {
    ADD_REPOSITORY: 3,
    UPDATE_REPOSITORY: 3,
    REMOVE_REPOSITORY: 3,
    SET_SYNC_STATUS: 3,
    ADD_CYCLE: 5,
    UPDATE_CYCLE: 5,
    FINISH_CYCLE: 5,
    START_NEXT_CYCLE: 5,
    DELETE_CYCLE: 5,
  },
  Ticket: {
    LINK_ISSUE: 3,
    REQUEST_PUBLISH: 3,
    CANCEL_PUBLISH: 3,
    APPLY_REMOTE: 3,
    MARK_PUSHED: 3,
    SET_CONFLICT: 3,
    RESOLVE_CONFLICT: 3,
    STOP_TRACKING: 3,
    RESUME_TRACKING: 3,
    REPOINT_ISSUE: 3,
    IMPORT_REMOTE_COMMENT: 3,
    APPLY_REMOTE_COMMENT_EDIT: 3,
    APPLY_REMOTE_COMMENT_DELETE: 3,
  },
  Account: { REGISTER_DEVICE: 8, TOUCH_DEVICE: 8, REVOKE_DEVICE: 8 },
  View: {},
};

/** Shared enums of 03 that belong to models of later milestones. */
const LATER_ENUMS = new Set(["InitiativeStatus"]);

const OPERATION = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
const PASCAL = /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)*$/;
const FIELD = /^[a-z][A-Za-z0-9]*/;

export function actionType(operationName: string): string {
  return operationName.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
}

function withoutParentheses(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(/\([^()]*\)/g, "");
  } while (current !== previous);
  return current;
}

function leadingOperations(text: string): string[] {
  return codeSpans(withoutParentheses(text))
    .map((span) => span.trim().split(/[\s{]/)[0])
    .filter((token) => OPERATION.test(token));
}

/** The raw text of the `## <name> (` section of 03, code blocks included. */
function rawSection(spec: string, prefix: string): string {
  const lines = spec.split("\n");
  const start = lines.findIndex((line) => line.startsWith(prefix));
  if (start < 0) return "";
  const end = lines.findIndex(
    (line, index) => index > start && line.startsWith("## "),
  );
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

function graphqlBlocks(text: string): DefinitionNode[] {
  const blocks = [...text.matchAll(/```graphql\n([\s\S]*?)```/g)];
  return blocks.flatMap((block) => [...parse(block[1]).definitions]);
}

type Named = ObjectTypeDefinitionNode | EnumTypeDefinitionNode;

function namedTypes(
  definitions: readonly DefinitionNode[],
): Map<string, Named> {
  const map = new Map<string, Named>();
  for (const node of definitions) {
    if (
      node.kind === Kind.OBJECT_TYPE_DEFINITION ||
      node.kind === Kind.ENUM_TYPE_DEFINITION
    )
      map.set(node.name.value, node);
  }
  return map;
}

/** The operations 03 lists in a model's section. */
export function specOperations(spec: string, model: string): string[] {
  const section = rawSection(spec, `## ${model} (`);
  const lines = proseLines(section);
  const found = new Set<string>();
  for (const table of tables(lines)) {
    const column = table.header.indexOf("Operations");
    if (column < 0) continue;
    for (const row of table.rows)
      leadingOperations(row.cells[column] ?? "").forEach((op) => found.add(op));
  }
  for (const { text } of lines) {
    const match = /^(?:View )?[Oo]perations: (.*)$/.exec(text);
    if (!match) continue;
    const list = match[1].split("Dashboard operations:")[0];
    leadingOperations(list).forEach((op) => found.add(op));
  }
  // The plan section lists its operations as bullets, not in that sentence.
  if (found.size === 0) {
    for (const { text } of lines) {
      if (!text.startsWith("- ")) continue;
      leadingOperations(text).forEach((op) => found.add(op));
    }
  }
  return [...found];
}

export type CatalogRow = {
  where: string;
  operations: string[];
  /** Input field names besides `at`; null when the row points elsewhere. */
  fields: string[] | null;
  errors: string[];
};

function inputFields(cell: string): string[] | null {
  const text = withoutParentheses(cell).trim();
  if (text === "—") return [];
  if (text.includes("…")) return null;
  const first = text.split(/\.\s|;/)[0];
  const spans = codeSpans(first);
  if (spans.length === 0) return null;
  return spans.flatMap((span) =>
    span.split(",").flatMap((part) =>
      part.split("|").flatMap((alternative) => {
        const name = FIELD.exec(alternative.trim())?.[0];
        return name ? [name] : [];
      }),
    ),
  );
}

/** `EditNotFound {index}` names the error EditNotFound. */
function errorToken(span: string): string {
  return span.replace(/\s*\{[^}]*\}\s*$/, "");
}

/** The rows of the operation tables of 03 and 05: Operation, Input, Errors. */
export function catalogRows(file: string, text: string): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (const table of tables(proseLines(text))) {
    const [operation, input, errors] = ["Operation", "Input", "Errors"].map(
      (name) => table.header.indexOf(name),
    );
    if (operation < 0 || input < 0 || errors < 0) continue;
    for (const row of table.rows) {
      rows.push({
        where: `${file}:${row.line}`,
        operations: leadingOperations(row.cells[operation] ?? ""),
        fields: inputFields(row.cells[input] ?? ""),
        errors: codeSpans(withoutParentheses(row.cells[errors] ?? ""))
          .map(errorToken)
          .filter((span) => PASCAL.test(span)),
      });
    }
  }
  return rows;
}

const sorted = (values: Iterable<string>) => [...values].sort().join(", ");

function compareSets(
  what: string,
  expected: Iterable<string>,
  actual: Iterable<string>,
): string[] {
  const want = new Set(expected);
  const have = new Set(actual);
  const missing = [...want].filter((value) => !have.has(value));
  const extra = [...have].filter((value) => !want.has(value));
  if (missing.length === 0 && extra.length === 0) return [];
  return [
    `${what}: the spec has [${sorted(want)}], the code has [${sorted(have)}]` +
      (missing.length ? `; missing ${sorted(missing)}` : "") +
      (extra.length ? `; not in the spec ${sorted(extra)}` : ""),
  ];
}

function fieldTypes(node: ObjectTypeDefinitionNode): Map<string, string> {
  return new Map(
    (node.fields ?? []).map((field) => [field.name.value, print(field.type)]),
  );
}

/** Object and enum types reachable from `root` in a parsed SDL. */
function reachable(types: Map<string, Named>, root: string): Named[] {
  const seen = new Map<string, Named>();
  const visit = (name: string) => {
    const node = types.get(name);
    if (!node || seen.has(name)) return;
    seen.set(name, node);
    if (node.kind === Kind.OBJECT_TYPE_DEFINITION) {
      for (const field of node.fields ?? [])
        visit(print(field.type).replace(/[[\]!]/g, ""));
    }
  };
  visit(root);
  return [...seen.values()];
}

/**
 * Every difference between 03 (with the input tables of 05) and the models'
 * code: state types and fields, operation names, input fields and errors.
 */
export function compareModels(
  domainSpec: string,
  ticketSpec: string,
  models: ModelContract[],
  milestone: number,
  planSpec = "",
): string[] {
  const failures: string[] = [];
  const shared = graphqlBlocks(rawSection(domainSpec, "## Shared types"));
  const rows = [
    ...catalogRows("03-domain-model.md", domainSpec),
    ...catalogRows("05-tickets.md", ticketSpec),
    ...(planSpec === "" ? [] : catalogRows("07-plans.md", planSpec)),
  ];
  const declaredEnums = new Set<string>();

  for (const model of models) {
    const section = rawSection(domainSpec, `## ${model.name} (`);
    const specTypes = namedTypes([...shared, ...graphqlBlocks(section)]);
    const codeTypes = namedTypes(parse(model.stateSdl).definitions);
    codeTypes.forEach((node, name) => {
      if (node.kind === Kind.ENUM_TYPE_DEFINITION) declaredEnums.add(name);
    });

    for (const node of reachable(codeTypes, `${model.name}State`)) {
      const name = node.name.value;
      const spec = specTypes.get(name);
      if (!spec || spec.kind !== node.kind) {
        failures.push(`${model.name}: the type ${name} is not in 03`);
        continue;
      }
      if (node.kind === Kind.ENUM_TYPE_DEFINITION) {
        failures.push(
          ...compareSets(
            `${model.name}: enum ${name}`,
            (spec as EnumTypeDefinitionNode).values?.map((v) => v.name.value) ??
              [],
            node.values?.map((v) => v.name.value) ?? [],
          ),
        );
        continue;
      }
      const want = fieldTypes(spec as ObjectTypeDefinitionNode);
      const have = fieldTypes(node);
      failures.push(
        ...compareSets(`${model.name}: type ${name}`, want.keys(), have.keys()),
      );
      for (const [field, type] of have) {
        const expected = want.get(field);
        if (expected && expected !== type)
          failures.push(
            `${model.name}: ${name}.${field} is ${type} in the code and ${expected} in 03`,
          );
      }
    }

    const later = LATER[model.name] ?? {};
    const specOps = specOperations(domainSpec, model.name);
    const codeOps = new Map(model.operations.map((op) => [op.type, op]));
    for (const op of specOps) {
      const due = later[op];
      if (due === undefined && !codeOps.has(op))
        failures.push(`${model.name}: ${op} is in 03 and not in the code`);
      if (due !== undefined && codeOps.has(op))
        failures.push(
          `${model.name}: ${op} is declared; remove it from LATER in scripts/criteria/model-contract.ts`,
        );
      if (due !== undefined && due <= milestone && !codeOps.has(op))
        failures.push(
          `${model.name}: ${op} arrives with M${due} and MILESTONE is ${milestone}`,
        );
    }
    for (const op of codeOps.keys()) {
      if (!specOps.includes(op))
        failures.push(`${model.name}: ${op} is in the code and not in 03`);
    }

    for (const [type, op] of codeOps) {
      const row = rows.find((r) => r.operations.includes(type));
      if (!row) {
        failures.push(
          `${model.name}: ${type} has no row in the tables of 03 or 05`,
        );
        continue;
      }
      failures.push(
        ...compareSets(`${row.where} ${type} errors`, row.errors, op.errors),
      );
      if (row.fields === null) continue;
      const input = parse(op.inputSdl).definitions.find(
        (node): node is InputObjectTypeDefinitionNode =>
          node.kind === Kind.INPUT_OBJECT_TYPE_DEFINITION &&
          actionType(node.name.value.replace(/Input$/, "")) === type,
      );
      const fields = (input?.fields ?? [])
        .map((field) => field.name.value)
        .filter((name) => name !== "at");
      if (!input?.fields?.some((field) => field.name.value === "at"))
        failures.push(`${model.name}: ${type} has no at input`);
      failures.push(
        ...compareSets(`${row.where} ${type} input`, row.fields, fields),
      );
    }
  }

  for (const node of shared) {
    if (node.kind !== Kind.ENUM_TYPE_DEFINITION) continue;
    const name = node.name.value;
    if (!declaredEnums.has(name) && !LATER_ENUMS.has(name))
      failures.push(`the shared enum ${name} of 03 is in no model`);
  }
  return failures;
}
