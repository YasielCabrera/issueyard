import type {
  IProcessorHostModuleBase,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import type { Action } from "document-model";
import { Spike } from "../q18/model/index.js";

/**
 * Two routes, registered once by the factory's outer function, as 10's MCP
 * route would be:
 *
 * - `q07/prepare {documentId, by}` builds an `INCREMENT` action, unsigned,
 *   with its id and timestamp, and returns it.
 * - `q07/submit {documentId, action}` submits the action through
 *   `module.dispatch`, exactly as the client sent it, and returns the job.
 *
 * The client signs between the two calls with a key the Switchboard doesn't
 * hold.
 */
export const processorFactory = (module: IProcessorHostModuleBase) => {
  module.http?.post("q07/prepare", { auth: "renown-optional" }, async (req) => {
    const body = (await req.json()) as { by: number };
    return Response.json({ action: Spike.actions.increment({ by: body.by }) });
  });
  module.http?.post("q07/submit", { auth: "renown-optional" }, async (req) => {
    const body = (await req.json()) as { documentId: string; action: Action };
    try {
      const job = await module.dispatch.execute(body.documentId, "main", [
        body.action,
      ]);
      return Response.json({ job });
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 422 },
      );
    }
  });
  return (): Promise<ProcessorRecord[]> => Promise.resolve([]);
};
