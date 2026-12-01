import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { factoryOpened, Q30Reservations, reserve } from "./processor.js";

const ReserveResult = ph.object("Q30ReserveResult", {
  fields: {
    ok: ph.Boolean({ required: true }),
    key: ph.String({ required: true }),
    source: ph.String(),
    error: ph.String(),
    factoryOpened: ph.Boolean({ required: true }),
  },
});

const Row = ph.object("Q30Row", {
  fields: {
    key: ph.String({ required: true }),
    source: ph.String({ required: true }),
  },
});

const DirectWrite = ph.object("Q30DirectWrite", {
  fields: {
    hasInsertInto: ph.Boolean({ required: true }),
    error: ph.String(),
  },
});

export class Q30Subgraph extends Subgraph {
  static override readonly subgraphName = "q30-reservations";

  static override getSchema(
    schema: SchemaBuilder<Q30Subgraph>,
  ): readonly SubgraphSchemaEntry<Q30Subgraph>[] {
    return [
      schema.mutation("q30Reserve", {
        args: { key: ph.String({ required: true }) },
        type: ph.ref(ReserveResult, { required: true }),
        resolve: async ({ args }) => {
          const result = await reserve(args.key, "mutation");
          return {
            ...result,
            source: result.ok ? result.source : null,
            error: result.ok ? null : result.error,
            factoryOpened: factoryOpened(),
          };
        },
      }),
      schema.query("q30Rows", {
        type: ph.list(ph.ref(Row, { required: true }), { required: true }),
        resolve: async ({ subgraph }) =>
          Q30Reservations.query("any-drive", subgraph.relationalDb)
            .selectFrom("q30_reservations")
            .select(["key", "source"])
            .orderBy("reserved_at")
            .execute(),
      }),
      // The control: the subgraph's own handle, which the docs say can't write.
      schema.mutation("q30DirectWrite", {
        args: { key: ph.String({ required: true }) },
        type: ph.ref(DirectWrite, { required: true }),
        resolve: async ({ args, subgraph }) => {
          const builder = Q30Reservations.query(
            "any-drive",
            subgraph.relationalDb,
          ) as unknown as Record<string, unknown>;
          const insertInto = builder.insertInto as
            | ((table: string) => {
                values(v: object): { execute(): Promise<unknown> };
              })
            | undefined;
          if (typeof insertInto !== "function") {
            return { hasInsertInto: false, error: null };
          }
          try {
            await insertInto
              .call(builder, "q30_reservations")
              .values({
                key: args.key,
                source: "subgraph.relationalDb",
                reserved_at: new Date().toISOString(),
              })
              .execute();
            return { hasInsertInto: true, error: null };
          } catch (error) {
            return {
              hasInsertInto: true,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      }),
    ];
  }
}
