// The index client (ui/lib/index-client.ts) against the contract of 18: every
// document it sends validates against the SDL of 18 "Schema", and its result
// types hold exactly the fields of the subgraph's schema descriptors.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { InputOf, SourceOf } from "document-model";
import { buildSchema, parse, validate } from "graphql";
import { DOCUMENTS } from "../../ui/lib/index-client.js";
import type * as Client from "../../ui/lib/index-client.js";
import type * as Contract from "../../subgraphs/ticket-landia/schema.js";

const spec = readFileSync(
  join(import.meta.dirname, "../../docs/specs/18-index-api.md"),
  "utf8",
);
const readSide = spec.slice(
  spec.indexOf("## Schema"),
  spec.indexOf("## Errors"),
);
const sdl = [...readSide.matchAll(/```graphql\n([\s\S]*?)```/g)]
  .map((block) => block[1])
  .join("\n");

type Exact<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;
type Fits<A, B> = [A] extends [B] ? true : false;

const checks: [
  Exact<Client.TicketRow, SourceOf<typeof Contract.TicketRow>>,
  Fits<SourceOf<typeof Contract.TicketRow>, Client.TicketRow>,
  Exact<Client.TicketGroup, SourceOf<typeof Contract.TicketGroup>>,
  Exact<Client.TicketPage, SourceOf<typeof Contract.TicketPage>>,
  Exact<Client.SearchHit, SourceOf<typeof Contract.SearchHit>>,
  Fits<SourceOf<typeof Contract.SearchHit>, Client.SearchHit>,
  Exact<Client.RefResult, SourceOf<typeof Contract.RefResult>>,
  Fits<SourceOf<typeof Contract.RefResult>, Client.RefResult>,
  Exact<Client.IndexStatus, SourceOf<typeof Contract.IndexStatus>>,
  Exact<Client.ChangeBatch, SourceOf<typeof Contract.ChangeBatch>>,
  Exact<Client.TicketQuery, InputOf<typeof Contract.TicketQuery>>,
] = [true, true, true, true, true, true, true, true, true, true, true];

describe("the index client", () => {
  it("holds the fields of the schema descriptors", () => {
    expect(checks.every(Boolean)).toBe(true);
  });

  it.each(Object.entries(DOCUMENTS))(
    "sends %s as a document the SDL of 18 accepts",
    (_name, document) => {
      expect(validate(buildSchema(sdl), parse(document))).toEqual([]);
    },
  );
});
