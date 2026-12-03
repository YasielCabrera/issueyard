// 05 "Undo": the user's own last gesture on a ticket, undone with inverse
// operations while its operations are still the newest in the document.
// Powerhouse's own undo retracts whoever's last operation, so it isn't used.
import { Ticket } from "document-models/ticket";
import type { TicketAction, TicketState } from "../../lib/workspace.js";

type Input = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * The inverse of `action` applied on `before`, or null when it isn't
 * undoable or changed nothing (an add of a value already there).
 */
export function inverseOf(
  before: TicketState,
  action: TicketAction,
  at: string,
): TicketAction | null {
  const input = action.input as Input;
  const a = Ticket.actions;
  switch (action.type) {
    case "SET_TITLE":
      return before.title === input.title
        ? null
        : a.setTitle({ title: before.title, at });
    case "SET_STATUS":
      return a.setStatus({
        statusId: before.statusId,
        sortKey: before.sortKey,
        at,
      });
    case "SET_SORT_KEY":
      return a.setSortKey({ sortKey: before.sortKey, at });
    case "SET_PRIORITY":
      return before.priority === input.priority
        ? null
        : a.setPriority({ priority: before.priority, at });
    case "SET_ESTIMATE":
      return a.setEstimate({ estimate: before.estimate ?? null, at });
    case "SET_DATES":
      return a.setDates({
        startDate: before.startDate ?? null,
        dueDate: before.dueDate ?? null,
        at,
      });
    case "SET_CYCLE":
      return a.setCycle({ cycleId: before.cycleId ?? null, at });
    case "SET_INITIATIVE":
      return a.setInitiative({ initiativeId: before.initiativeId ?? null, at });
    case "SET_PARENT":
      return a.setParent({ parentId: before.parentId ?? null, at });
    case "ADD_ASSIGNEE": {
      const present = before.assignees.some(
        (x) =>
          (input.address &&
            x.address?.toLowerCase() === text(input.address).toLowerCase()) ||
          (input.githubLogin &&
            x.githubLogin?.toLowerCase() ===
              text(input.githubLogin).toLowerCase()),
      );
      return present ? null : a.removeAssignee({ ...pickAssignee(input), at });
    }
    case "REMOVE_ASSIGNEE": {
      const present = before.assignees.some(
        (x) =>
          (input.address &&
            x.address?.toLowerCase() === text(input.address).toLowerCase()) ||
          (input.githubLogin &&
            x.githubLogin?.toLowerCase() ===
              text(input.githubLogin).toLowerCase()),
      );
      return present ? a.addAssignee({ ...pickAssignee(input), at }) : null;
    }
    case "ADD_LABEL":
      return before.labelIds.includes(String(input.labelId))
        ? null
        : a.removeLabel({ labelId: String(input.labelId), at });
    case "REMOVE_LABEL":
      return before.labelIds.includes(String(input.labelId))
        ? a.addLabel({ labelId: String(input.labelId), at })
        : null;
    case "ADD_RELATION": {
      const same = before.relations.some(
        (r) =>
          r.kind === input.kind && r.targetTicketId === input.targetTicketId,
      );
      return same ? null : a.removeRelation({ id: String(input.id), at });
    }
    case "REMOVE_RELATION": {
      const relation = before.relations.find((r) => r.id === input.id);
      return relation
        ? a.addRelation({
            id: relation.id,
            kind: relation.kind,
            targetTicketId: relation.targetTicketId,
            at,
          })
        : null;
    }
    case "ADD_ATTACHMENT": {
      const same = before.attachments.some((x) => x.ref === input.ref);
      return same ? null : a.removeAttachment({ id: String(input.id), at });
    }
    case "REMOVE_ATTACHMENT": {
      const x = before.attachments.find((y) => y.id === input.id);
      return x
        ? a.addAttachment({
            id: x.id,
            ref: x.ref,
            name: x.name,
            mimeType: x.mimeType,
            sizeBytes: x.sizeBytes,
            at,
          })
        : null;
    }
    case "ARCHIVE":
      return before.archivedAt ? null : a.restore({ at });
    case "RESTORE":
      return before.archivedAt ? a.archive({ at }) : null;
    case "ADD_REACTION": {
      const comment = before.comments.find((c) => c.id === input.id);
      return comment
        ? a.removeReaction({
            id: String(input.id),
            emoji: String(input.emoji),
            at,
          })
        : null;
    }
    default:
      return null;
  }
}

function pickAssignee(input: Input) {
  return input.address
    ? { address: text(input.address) }
    : { githubLogin: text(input.githubLogin) };
}

/**
 * The inverses of a gesture, in reverse order of the actions, each computed
 * on the state before its action (05: "each with the previous value").
 */
export function inversesOf(
  before: TicketState,
  actions: readonly TicketAction[],
  at: string,
  reduce: (state: TicketState, action: TicketAction) => TicketState,
): TicketAction[] {
  const inverses: TicketAction[] = [];
  let state = before;
  for (const action of actions) {
    const inverse = inverseOf(state, action, at);
    if (inverse) inverses.unshift(inverse);
    state = reduce(state, action);
  }
  return inverses;
}

export type Gesture = {
  ticketId: string;
  /** The ticket's global revision before the gesture. */
  revisionBefore: number;
  /** The ticket's global revision once the gesture's operations applied. */
  revisionAfter: number;
  /** Builds the inverse actions at undo time. */
  inverses: (at: string) => TicketAction[];
  /**
   * Set while the gesture's write hasn't landed: it resolves true once it
   * has (and `revisionAfter` is then the real one), false when it failed and
   * the gesture left the stack. An Undo made meanwhile waits for it.
   */
  landing?: Promise<boolean>;
};

const LIMIT = 50;
let gestures: Gesture[] = [];
const listeners = new Set<() => void>();

/** The session's undoable gestures, newest last, at most 50 (05). */
export const undoStack = {
  push(gesture: Gesture) {
    gestures = [...gestures, gesture].slice(-LIMIT);
    for (const l of listeners) l();
  },
  /** The newest gesture on `ticketId`. */
  top(ticketId: string) {
    return gestures.findLast((g) => g.ticketId === ticketId);
  },
  /** The gesture's write landed with the ticket at `revisionAfter`. */
  landed(gesture: Gesture, revisionAfter: number) {
    gesture.revisionAfter = revisionAfter;
    gesture.landing = undefined;
    gestures = [...gestures];
    for (const l of listeners) l();
  },
  remove(gesture: Gesture) {
    gestures = gestures.filter((g) => g !== gesture);
    for (const l of listeners) l();
  },
  /**
   * After `gesture` was undone, leaving the ticket at `revision`, the gesture
   * before it is the newest again: its operations and the undone pair are all
   * the user's own (05: "the contiguous run of the user's own operations").
   */
  undone(gesture: Gesture, revision: number) {
    gestures = gestures.filter((g) => g !== gesture);
    const previous = gestures.findLast((g) => g.ticketId === gesture.ticketId);
    if (previous && previous.revisionAfter === gesture.revisionBefore) {
      gestures = gestures.map((g) =>
        g === previous ? { ...g, revisionAfter: revision } : g,
      );
    }
    for (const l of listeners) l();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  snapshot: () => gestures,
  clear() {
    gestures = [];
  },
};

/**
 * Whether `gesture` may be undone on a ticket whose global revision is
 * `revision`: only while no operation came after it.
 */
export const canUndo = (gesture: Gesture | undefined, revision: number) =>
  gesture !== undefined &&
  (gesture.landing !== undefined || gesture.revisionAfter === revision);
