import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Spike } from "../q18/model/index.js";

/**
 * One mutation that checks the caller as the docs say, then writes with
 * `request.clients.write`, the Switchboard's own write client. It answers
 * with the job's outcome per action, as JSON.
 */
export class Q20Subgraph extends Subgraph {
  static override readonly subgraphName = "q20";

  static override getSchema(
    schema: SchemaBuilder<Q20Subgraph>,
  ): readonly SubgraphSchemaEntry<Q20Subgraph>[] {
    return [
      schema.mutation("q20Write", {
        args: {
          documentId: ph.String({ required: true }),
          tag: ph.String({ required: true }),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const handle = await subgraph.assertCanWrite(
            args.documentId,
            request,
          );
          const write = await request.clients.write.execute(
            handle.fetchIdentifier,
            "main",
            [
              Spike.actions.addItem({
                id: `mutation-${args.tag}`,
                label: "written by the mutation",
              }),
            ],
          );
          const { job } = await write.readable;
          return JSON.stringify({
            status: job.status,
            actions: job.result?.actions ?? null,
          });
        },
      }),
    ];
  }
}
