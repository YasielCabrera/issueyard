import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";

/**
 * Drops the cached credential of one key on this Switchboard, as
 * `revokeAgent` does through `subgraph.credentials`.
 */
export class Q36InvalidateSubgraph extends Subgraph {
  static override readonly subgraphName = "q36-invalidate";

  static override getSchema(
    schema: SchemaBuilder<Q36InvalidateSubgraph>,
  ): readonly SubgraphSchemaEntry<Q36InvalidateSubgraph>[] {
    return [
      schema.mutation("q36Invalidate", {
        args: {
          address: ph.String({ required: true }),
          appKey: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          subgraph.credentials.invalidateCredential(
            args.address,
            1,
            args.appKey,
          );
          return true;
        },
      }),
    ];
  }
}
