import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { serverInfo } from "./index.js";
import { ServerInfo } from "./schema.js";

/**
 * 18 "Caller": the fields that need no sign-in, on a path of their own so
 * only this path is exempt from `REQUIRE_AUTHENTICATED_CALLER`. `invite`
 * joins it with invitations in M8.
 *
 * The root field is `publicServerInfo`, not `serverInfo`: Switchboard merges
 * every subgraph into `/graphql`, and a root field two subgraphs both serve
 * leaves the second one out of it and fails `ph model check`. The signed-in
 * `serverInfo` of the index subgraph is unchanged.
 */
export class TicketLandiaPublicSubgraph extends Subgraph {
  static override readonly subgraphName = "ticket-landia-public";

  static override getSchema(
    schema: SchemaBuilder<TicketLandiaPublicSubgraph>,
  ): readonly SubgraphSchemaEntry<TicketLandiaPublicSubgraph>[] {
    return [
      schema.query("publicServerInfo", {
        type: ph.ref(ServerInfo, { required: true }),
        resolve: () => serverInfo(),
      }),
    ];
  }
}
