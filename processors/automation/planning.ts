import { deletedDocumentId } from "@powerhousedao/shared/processors";
import type { Action, OperationWithContext } from "document-model";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  DOCUMENT_TYPES,
  actionType,
  applied,
  inputOf,
  type Clock,
  type WorkspaceInfo,
} from "../shared/index.js";
import type { Dispatcher, IndexLookups, Workspaces } from "./service.js";

/** What the planning cleanup of 09 may use from the automation service. */
export type PlanningHost = {
  dispatcher: Dispatcher;
  index: IndexLookups;
  workspaces: Workspaces;
  clock: Clock;
  /** The workspace of a project when this Switchboard owns it. */
  owned(projectId: string): Promise<WorkspaceInfo | undefined>;
  /** True once per key: a redelivery and a second drive's instance get false. */
  claim(key: string): Promise<boolean>;
  send(documentId: string, actions: Action[]): Promise<void>;
};

/**
 * 09 PL4: after a cycle or an initiative is deleted, `SET_CYCLE` and
 * `SET_INITIATIVE` with null go to each of its tickets. One run per deleting
 * operation, on the Switchboard that owns the workspace.
 */
export async function planningCleanup(
  host: PlanningHost,
  entry: OperationWithContext,
): Promise<void> {
  const { documentType, documentId } = entry.context;
  const at = host.clock.now().toISOString();
  if (documentType === DOCUMENT_TYPES.project) {
    if (
      entry.context.scope !== "global" ||
      !applied(entry) ||
      actionType(entry) !== "DELETE_CYCLE"
    )
      return;
    const { id } = inputOf<{ id: string }>(entry);
    if (
      !(await host.owned(documentId)) ||
      !(await host.claim(entry.operation.id))
    )
      return;
    for (const ticket of await host.index.ticketsInCycle(documentId, id))
      await host.send(ticket.id, [
        Ticket.actions.setCycle({ cycleId: null, at }),
      ]);
  } else if (documentType === DOCUMENT_TYPES.initiative) {
    if (deletedDocumentId(entry) === undefined) return;
    const tickets = await host.index.ticketsInInitiative(documentId);
    if (
      tickets.length === 0 ||
      !(await host.owned(tickets[0].project_id)) ||
      !(await host.claim(entry.operation.id))
    )
      return;
    for (const ticket of tickets)
      await host.send(ticket.id, [
        Ticket.actions.setInitiative({ initiativeId: null, at }),
      ]);
  }
}
