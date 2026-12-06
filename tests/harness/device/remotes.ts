import { DriveCollectionId } from "@powerhousedao/reactor";
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import { TicketIndex } from "../../../processors/ticket-index/index.ts";
import { sharing } from "../../../processors/sharing/index.ts";
import {
  UpgradeBlockedError,
  upgradeWorkspaceDocuments,
} from "../../../subgraphs/ticket-landia/upgrade-gate.ts";

const required = { required: true } as const;

/**
 * Test-only entries a Switchboard of the harness loads beside the project's
 * subgraph: adding a remote at runtime through `syncManager.add`, as the
 * product's `attachReplica` does, and the owner's internal version gate.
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
      schema.mutation("harnessUpgradeWorkspaceDocuments", {
        args: {
          workspaceId: ph.PHID(required),
          documentType: ph.String(required),
          toVersion: ph.Int(required),
        },
        type: ph.list(ph.String(required), required),
        resolve: async ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          try {
            return await upgradeWorkspaceDocuments(
              {
                botRead: subgraph.readClient,
                write: subgraph.clientsOf(request as never).write,
                index: TicketIndex.query("index", subgraph.relationalDb),
                db: await sharing(),
              },
              args.workspaceId,
              args.documentType,
              args.toVersion,
            );
          } catch (error) {
            if (!(error instanceof UpgradeBlockedError)) throw error;
            throw new GraphQLError(error.message, {
              extensions: {
                code: "UPGRADE_BLOCKED",
                devices: error.devices.map((device) => device.label),
              },
            });
          }
        },
      }),
    ];
  }
}
