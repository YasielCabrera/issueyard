import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";

const REACTOR_DRIVE = "powerhouse/reactor-drive";

const CreatedDrive = ph.object("Q29CreatedDrive", {
  fields: {
    id: ph.String({ required: true }),
    documentType: ph.String({ required: true }),
    slug: ph.String(),
    name: ph.String(),
    preferredEditor: ph.String(),
  },
});

const AddedFile = ph.object("Q29AddedFile", {
  fields: {
    documentId: ph.String({ required: true }),
    nodeIds: ph.list(ph.String({ required: true }), { required: true }),
  },
});

/**
 * Creates drives at runtime from mutations, as `createWorkspace` would:
 * `q29CreateDrive` through the documented `write.drives.create`, and
 * `q29CreateReactorDrive` through `newDocument("powerhouse/reactor-drive")`
 * and `write.create`, the path `ReactorDriveClient.create` takes in source.
 */
export class Q29DrivesSubgraph extends Subgraph {
  static override readonly subgraphName = "q29-drives";

  static override getSchema(
    schema: SchemaBuilder<Q29DrivesSubgraph>,
  ): readonly SubgraphSchemaEntry<Q29DrivesSubgraph>[] {
    return [
      schema.mutation("q29CreateDrive", {
        args: {
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
        },
        type: ph.ref(CreatedDrive, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          const write = await request.clients.write.drives.create({
            global: { name: args.name },
            slug: args.slug,
            preferredEditor: "q29-drive-app",
          });
          await write.readable;
          return describe(await request.clients.read.get(write.documentId));
        },
      }),
      schema.mutation("q29CreateReactorDrive", {
        args: {
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
        },
        type: ph.ref(CreatedDrive, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          subgraph.assertCanCreate(request);
          const drive = await request.clients.read.newDocument(REACTOR_DRIVE, {
            initialState: { global: { name: args.name, icon: null } },
          } as never);
          drive.header.slug = args.slug;
          drive.header.name = args.name;
          drive.header.meta = {
            ...drive.header.meta,
            preferredEditor: "q29-drive-app",
          };
          const write = await request.clients.write.create(drive);
          await write.readable;
          return describe(await request.clients.read.get(write.documentId));
        },
      }),
      schema.mutation("q29AddFile", {
        args: {
          driveId: ph.String({ required: true }),
          documentType: ph.String({ required: true }),
          name: ph.String({ required: true }),
        },
        type: ph.ref(AddedFile, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const drive = await subgraph.assertCanWrite(args.driveId, request);
          const document = await request.clients.read.newDocument(
            args.documentType,
            { name: args.name },
          );
          const write = await request.clients.write.drives.addFile(
            drive.fetchIdentifier,
            document,
          );
          await write.readable;
          const page = await request.clients.read.drives.listNodes(
            drive.fetchIdentifier,
          );
          return {
            documentId: write.documentId,
            nodeIds: page.results.map((node) => node.id),
          };
        },
      }),
    ];
  }
}

function describe(document: {
  header: {
    id: string;
    documentType: string;
    slug?: string;
    name?: string;
    meta?: { preferredEditor?: string };
  };
}) {
  return {
    id: document.header.id,
    documentType: document.header.documentType,
    slug: document.header.slug ?? null,
    name: document.header.name ?? null,
    preferredEditor: document.header.meta?.preferredEditor ?? null,
  };
}
