import type { Subgraph } from "@powerhousedao/reactor-api";
import { TicketIndex } from "../../processors/ticket-index/index.js";
import type { PublicContext } from "./sharing-types.js";

/** The reads of a field that needs no sign-in, for the public subgraph and the index subgraph's `invite`. */
export function publicContext(
  subgraph: Pick<Subgraph, "readClient" | "relationalDb">,
): PublicContext {
  return {
    botRead: subgraph.readClient,
    index: TicketIndex.query("index", subgraph.relationalDb),
    now: () => new Date(),
  };
}
