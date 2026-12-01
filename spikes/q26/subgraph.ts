import { DriveCollectionId, type ISyncManager } from "@powerhousedao/reactor";
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";

const Remote = ph.object("Q26Remote", {
  fields: {
    name: ph.String({ required: true }),
    collection: ph.String({ required: true }),
    channelType: ph.String({ required: true }),
    channelClass: ph.String({ required: true }),
    url: ph.String(),
  },
});

function describe(remote: ReturnType<ISyncManager["list"]>[number]) {
  const parameters = remote.meta.channelConfig.parameters as {
    url?: unknown;
  };
  return {
    name: remote.meta.name,
    collection: remote.meta.collectionId.key,
    channelType: remote.meta.channelConfig.type,
    channelClass: remote.channel.constructor.name,
    url: typeof parameters.url === "string" ? parameters.url : null,
  };
}

/**
 * Adds a remote at runtime through `this.syncManager.add`, the path the docs
 * give for sync on the server ("Sync drives between reactors"), as the
 * product's `attachReplica` mutation would.
 */
export class Q26RemotesSubgraph extends Subgraph {
  static override readonly subgraphName = "q26-remotes";

  static override getSchema(
    schema: SchemaBuilder<Q26RemotesSubgraph>,
  ): readonly SubgraphSchemaEntry<Q26RemotesSubgraph>[] {
    return [
      schema.mutation("q26AddRemote", {
        args: {
          name: ph.String({ required: true }),
          driveId: ph.String({ required: true }),
          graphqlUrl: ph.String({ required: true }),
        },
        type: ph.ref(Remote, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          const remote = await subgraph.syncManager.add(
            args.name,
            DriveCollectionId.forDrive(args.driveId),
            { type: "gql", parameters: { url: args.graphqlUrl } },
          );
          return describe(remote);
        },
      }),
      schema.query("q26Remotes", {
        type: ph.list(ph.ref(Remote, { required: true }), { required: true }),
        resolve: ({ request, subgraph }) => {
          subgraph.assertCanCreate(request);
          return subgraph.syncManager.list().map(describe);
        },
      }),
    ];
  }
}
