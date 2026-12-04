import { readFileSync } from "node:fs";
import { join } from "node:path";
import { projectSubgraphGraphQL, readSubgraphProtocol } from "document-model";
import {
  Kind,
  parse,
  print,
  visit,
  type DefinitionNode,
  type DocumentNode,
  type TypeNode,
} from "graphql";
import { describe, expect, it } from "vitest";
import { codeSpans, proseLines, sections, tables } from "./markdown.ts";
import { TicketLandiaSubgraph } from "../../subgraphs/ticket-landia/index.ts";

/**
 * Fields through M3 must all be registered. Chunk 3's lanes register their M4
 * fields one at a time, so a later field is compared once it is present.
 */
const CONTRACT_MILESTONE = 3;
const ROOTS = new Set(["Query", "Mutation", "Subscription"]);

const spec = readFileSync(
  join(import.meta.dirname, "../../docs/specs/18-index-api.md"),
  "utf8",
);

function producedSdl(): DocumentNode {
  const read = readSubgraphProtocol(TicketLandiaSubgraph);
  if (read.kind !== "code-first") throw new Error(`${read.kind} subgraph`);
  const { definition, diagnostics } = read.protocol.describe();
  if (!definition) throw new Error(JSON.stringify(diagnostics));
  return parse(print(projectSubgraphGraphQL(definition) as DocumentNode));
}

/** Root field and argument milestones, from the tables of 18. */
function milestones() {
  const fields = new Map<string, number>();
  const args = new Map<string, number>();
  const milestone = (text: string) =>
    Number(/M(\d)/.exec(text)?.[1] ?? Number.POSITIVE_INFINITY);
  for (const section of sections(spec)) {
    for (const table of tables(section.body)) {
      const from = table.header.indexOf("From");
      if (from < 0) continue;
      const names = table.header[0] === "Mutation" ? 0 : from === 0 ? 1 : -1;
      if (names < 0) continue;
      for (const row of table.rows) {
        const cell = row.cells[from];
        for (const name of codeSpans(row.cells[names]))
          fields.set(
            name,
            Math.min(
              fields.get(name) ?? Number.POSITIVE_INFINITY,
              milestone(cell),
            ),
          );
        for (const match of cell.matchAll(/the `(\w+)` argument M(\d)/g))
          for (const name of codeSpans(row.cells[names]))
            args.set(`${name}.${match[1]}`, Number(match[2]));
      }
    }
  }
  return { fields, args };
}

const named = (type: TypeNode): string =>
  type.kind === Kind.NAMED_TYPE ? type.name.value : named(type.type);

function fullSpec(): DocumentNode {
  const blocks = [...spec.matchAll(/```graphql\n([\s\S]*?)```/g)];
  return parse(blocks.map((block) => block[1]).join("\n"));
}

/** Root fields kept when comparing against the contract milestone. */
function atMilestone(
  document: DocumentNode,
  milestone: number,
  present: Set<string>,
): DocumentNode {
  const { fields, args } = milestones();
  const due = (name: string, table: Map<string, number>) =>
    present.has(name) ||
    (table.get(name) ?? Number.POSITIVE_INFINITY) <= milestone;
  const trimmed = visit(document, {
    ObjectTypeDefinition(node) {
      if (!ROOTS.has(node.name.value)) return undefined;
      const kept = (node.fields ?? [])
        .filter((field) => due(field.name.value, fields))
        .map((field) => ({
          ...field,
          arguments: field.arguments?.filter(
            (arg) =>
              !args.has(`${field.name.value}.${arg.name.value}`) ||
              due(`${field.name.value}.${arg.name.value}`, args),
          ),
        }));
      return kept.length ? { ...node, fields: kept } : null;
    },
  });
  const byName = new Map(
    trimmed.definitions.flatMap((d) =>
      "name" in d && d.name ? [[d.name.value, d] as const] : [],
    ),
  );
  const reached = new Set<string>();
  const reach = (name: string) => {
    if (reached.has(name)) return;
    reached.add(name);
    const node = byName.get(name);
    if (!node || !("fields" in node)) return;
    for (const field of node.fields ?? []) {
      reach(named(field.type));
      for (const arg of ("arguments" in field ? field.arguments : []) ?? [])
        reach(named(arg.type));
    }
  };
  ROOTS.forEach(reach);
  return {
    ...trimmed,
    definitions: trimmed.definitions.filter(
      (d) => "name" in d && d.name && reached.has(d.name.value),
    ),
  };
}

/**
 * The spec's SDL for the root fields at or below the contract milestone, plus
 * the later fields a lane has already registered.
 */
function specSdl(present: Set<string>): DocumentNode {
  return atMilestone(fullSpec(), CONTRACT_MILESTONE, present);
}

/** Root field names of a document. */
function rootFields(document: DocumentNode): string[] {
  return document.definitions.flatMap((node) =>
    node.kind === Kind.OBJECT_TYPE_DEFINITION && ROOTS.has(node.name.value)
      ? (node.fields ?? []).map((field) => field.name.value)
      : [],
  );
}

/** Each definition printed without descriptions, fields and arguments sorted. */
function normalized(document: DocumentNode): Map<string, string> {
  const byName = <T extends { name: { value: string } }>(
    items?: readonly T[],
  ) =>
    items
      ? [...items].sort((a, b) => a.name.value.localeCompare(b.name.value))
      : items;
  const stripped = visit(document, {
    enter(node) {
      if ("description" in node && node.description)
        return { ...node, description: undefined };
      return undefined;
    },
    leave(node) {
      if ("fields" in node && Array.isArray(node.fields))
        return { ...node, fields: byName(node.fields) };
      if ("arguments" in node && node.kind === Kind.FIELD_DEFINITION)
        return { ...node, arguments: byName(node.arguments) };
      return undefined;
    },
  });
  return new Map(
    stripped.definitions.map((d: DefinitionNode) => [
      "name" in d && d.name ? d.name.value : d.kind,
      print(d),
    ]),
  );
}

describe("the ticket-landia subgraph schema", () => {
  // AC 18-1
  it("equals the SDL of 18 for the fields through M3 and the later fields present", () => {
    const produced = producedSdl();
    const present = new Set(rootFields(produced));
    const outside = [...present].filter(
      (name) => !rootFields(fullSpec()).includes(name),
    );
    expect(outside).toEqual([]);
    const want = normalized(specSdl(present));
    const have = normalized(produced);
    const differences = [...new Set([...want.keys(), ...have.keys()])]
      .sort()
      .filter((name) => want.get(name) !== have.get(name))
      .map(
        (name) =>
          `${name}\n  spec: ${want.get(name) ?? "absent"}\n  code: ${have.get(name) ?? "absent"}`,
      );
    expect(differences).toEqual([]);
  });

  it("reads the milestones of 18's tables", () => {
    const { fields, args } = milestones();
    expect(fields.get("listTickets")).toBe(1);
    expect(fields.get("indexChanges")).toBe(2);
    expect(fields.get("githubConflictCounts")).toBe(3);
    expect(fields.get("addGitHubConnection")).toBe(3);
    expect(fields.get("inbox")).toBe(6);
    expect(fields.get("editComment")).toBe(Number.POSITIVE_INFINITY);
    expect(args.get("createAccount.import")).toBe(8);
  });
});
