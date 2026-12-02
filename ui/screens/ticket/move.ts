// 05 "Move to another project": the mapping the dialog previews and the
// operations that carry it out.
import { Ticket } from "document-models/ticket";
import { defaultStatus } from "../../lib/statuses.js";
import type {
  ProjectState,
  Status,
  TicketAction,
  TicketDocument,
} from "../../lib/workspace.js";

export type StatusMapping = {
  from: Status | undefined;
  to: Status;
  byDefault: boolean;
};

/** The target status with the same name ignoring case, else the target's default of the same category. */
export function mapStatus(
  source: ProjectState,
  target: ProjectState,
  statusId: string,
): StatusMapping | undefined {
  const from = source.statuses.find((s) => s.id === statusId);
  const named =
    from &&
    target.statuses.find(
      (s) => s.name.toLowerCase() === from.name.toLowerCase(),
    );
  if (named) return { from, to: named, byDefault: false };
  const fallback = defaultStatus(
    target.statuses,
    from?.category ?? "UNSTARTED",
  );
  return fallback ? { from, to: fallback, byDefault: true } : undefined;
}

/** Labels matched by name ignoring case; the names that match nothing are dropped. */
export function mapLabels(
  source: ProjectState,
  target: ProjectState,
  labelIds: readonly string[],
) {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of labelIds) {
    const label = source.labels.find((l) => l.id === id);
    if (!label) continue;
    const match = target.labels.find(
      (l) => l.name.toLowerCase() === label.name.toLowerCase(),
    );
    if (match) kept.push(match.id);
    else dropped.push(label.name);
  }
  return { kept, dropped };
}

/** MOVE_TO_PROJECT for each ticket of the subtree, parent first (05). */
export function moveActions(
  subtree: readonly TicketDocument[],
  source: ProjectState,
  target: ProjectState & { id: string },
  at: string,
): { ticketId: string; action: TicketAction }[] {
  const moving = new Set(subtree.map((t) => t.header.id));
  return subtree.map((ticket) => {
    const state = ticket.state.global;
    const status = mapStatus(source, target, state.statusId);
    return {
      ticketId: ticket.header.id,
      action: Ticket.actions.moveToProject({
        projectId: target.id,
        statusId: status?.to.id ?? state.statusId,
        labelIds: mapLabels(source, target, state.labelIds).kept,
        parentId:
          state.parentId && moving.has(state.parentId) ? state.parentId : null,
        at,
      }),
    };
  });
}
