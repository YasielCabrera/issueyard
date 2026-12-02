import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Spike } from "../q18/model/index.js";
import { documentPolicy, type Rosters } from "./lib.js";

/**
 * Document creation through the owner's bot, the alternative to a member's
 * Connect creating the document: the mutation checks that the caller may
 * write the drive, then the bot stores the document with the template policy.
 */
export class Q38Subgraph extends Subgraph {
  static override readonly subgraphName = "q38";

  static override getSchema(
    schema: SchemaBuilder<Q38Subgraph>,
  ): readonly SubgraphSchemaEntry<Q38Subgraph>[] {
    return [
      schema.mutation("q38CreateDocument", {
        args: {
          driveId: ph.String({ required: true }),
          name: ph.String({ required: true }),
          rosters: ph.String({ required: true }),
          authAdmin: ph.String({ required: true }),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const drive = await subgraph.assertCanWrite(args.driveId, request);
          const rosters = JSON.parse(args.rosters) as Rosters;
          const caller = request.user?.address.toLowerCase() ?? "";
          let mayCreate = false;
          for (const id of [rosters.members, rosters.admins, rosters.owners]) {
            const roster = await request.clients.read.get(id);
            const members = (
              roster.state as { global?: { members?: string[] } }
            ).global?.members;
            if (members?.some((member) => member.toLowerCase() === caller)) {
              mayCreate = true;
            }
          }
          if (!mayCreate) {
            throw new Error("Only members create documents");
          }
          const document = await request.clients.read.newDocument(
            Spike.documentModel.global.id,
            {
              name: args.name,
              initialState: {
                auth: documentPolicy(rosters, args.authAdmin),
              },
            },
          );
          const added = await request.clients.write.drives.addFile(
            drive.fetchIdentifier,
            document,
          );
          await added.readable;
          return added.documentId;
        },
      }),
    ];
  }
}
