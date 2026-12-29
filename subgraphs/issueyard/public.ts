import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { hostIdentity } from "../../processors/allocator/index.js";
import { probeTrustedTeam } from "./admin.js";
import { serverInfo } from "./index.js";
import * as invites from "./invites.js";
import { publicContext } from "./public-context.js";
import { InvitePreview, ServerInfo } from "./schema.js";

/**
 * 18 "Caller": the fields that need no sign-in, on a path of their own so
 * only this path is exempt from `REQUIRE_AUTHENTICATED_CALLER`.
 *
 * The root field is `publicServerInfo`, not `serverInfo`: Switchboard merges
 * every subgraph into `/graphql`, and a root field two subgraphs both serve
 * leaves the second one out of it and fails `ph model check`. The signed-in
 * `serverInfo` of the index subgraph is unchanged.
 */
export class IssueyardPublicSubgraph extends Subgraph {
  static override readonly subgraphName = "issueyard-public";

  static override getSchema(
    schema: SchemaBuilder<IssueyardPublicSubgraph>,
  ): readonly SubgraphSchemaEntry<IssueyardPublicSubgraph>[] {
    return [
      schema.query("publicServerInfo", {
        type: ph.ref(ServerInfo, { required: true }),
        resolve: async ({ subgraph }) =>
          serverInfo(
            await probeTrustedTeam(
              subgraph.reactorClient,
              hostIdentity(subgraph.relationalDb)?.key ?? "",
            ),
            subgraph.relationalDb,
          ),
      }),
      schema.query("publicInvite", {
        args: { token: ph.String({ required: true }) },
        type: ph.ref(InvitePreview, { required: true }),
        resolve: ({ args, subgraph }) =>
          invites.invitePreview(publicContext(subgraph), args) as never,
      }),
    ];
  }
}
