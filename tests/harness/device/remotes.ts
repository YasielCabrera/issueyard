import { DriveCollectionId } from "@powerhousedao/reactor";
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";

const required = { required: true } as const;

/**
 * The test-only entry a Switchboard of the harness loads beside the project's
 * subgraph: adding a remote at runtime through `syncManager.add`, as the
 * product's `attachReplica` does.
 */
export class DeviceHarnessSubgraph extends Subgraph {
  static override readonly subgraphName = "device-harness";

  static override getSchema(
    schema: SchemaBuilder<DeviceHarnessSubgraph>,
  ): readonly SubgraphSchemaEntry<DeviceHarnessSubgraph>[] {
    return [
      schema.mutation("harnessAddRemote", {
        args: {
          name: ph.String(required),
          driveId: ph.String(required),
          graphqlUrl: ph.String(required),
        },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          await subgraph.syncManager.add(
            args.name,
            DriveCollectionId.forDrive(args.driveId),
            { type: "gql", parameters: { url: args.graphqlUrl } },
          );
          return true;
        },
      }),
    ];
  }
}
