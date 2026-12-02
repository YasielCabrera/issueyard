// The tree reads (ui/screens/views/tree/tree-reads.ts) against the contract
// of 18, as index-client-contract.test.ts checks the index client.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceOf } from "document-model";
import { buildSchema, parse, validate } from "graphql";
import type * as Contract from "../../subgraphs/ticket-landia/schema.js";
import {
  TREE_DOCUMENTS,
  createHttpTreeReads,
  type RelationRow,
} from "../../ui/screens/views/tree/tree-reads.js";

const spec = readFileSync(
  join(import.meta.dirname, "../../docs/specs/18-index-api.md"),
  "utf8",
);
const sdl = [
  ...spec
    .slice(spec.indexOf("## Schema"), spec.indexOf("## Errors"))
    .matchAll(/```graphql\n([\s\S]*?)```/g),
]
  .map((block) => block[1])
  .join("\n");

type Exact<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;
const exact: Exact<RelationRow, SourceOf<typeof Contract.RelationRow>> = true;

describe("the tree reads", () => {
  it("hold the fields of the relation descriptor", () => {
    expect(exact).toBe(true);
  });

  it.each(Object.entries(TREE_DOCUMENTS))(
    "send %s as a document the SDL of 18 accepts",
    (_name, document) => {
      expect(validate(buildSchema(sdl), parse(document))).toEqual([]);
    },
  );

  it("posts to the ticket-landia subgraph with the bearer token", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const reads = createHttpTreeReads(
      "http://127.0.0.1:4001",
      async () => "token",
      async (url, init) => {
        sent.push({ url: url as string, init: init! });
        return new Response(JSON.stringify({ data: { ticketRelations: [] } }));
      },
    );
    await reads.ticketRelations("workspace-1", ["ticket-1"]);
    expect(await reads.ticketChildren("workspace-1", [], false)).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("http://127.0.0.1:4001/graphql/ticket-landia");
    expect((sent[0].init.headers as Record<string, string>).authorization).toBe(
      "Bearer token",
    );
  });
});
