import { Ticket } from "document-models/ticket";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { IndexApi } from "../../lib/index-api.js";
import {
  atLeast,
  ticketKey,
  type PlanDocument,
  type ProjectDocument,
  type Role,
  type TicketAction,
  type TicketDocument,
  type TicketState,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { journal } from "./journal.js";
import { canUndo, inversesOf, undoStack, type Gesture } from "./undo.js";
import type { TicketWriter } from "./writer.js";

/** Everything a ticket screen reads: the ticket, its workspace and the caller. */
export type TicketScope = {
  ticket: TicketDocument;
  dispatch: Dispatch<TicketAction>;
  project: ProjectDocument | undefined;
  projects: ProjectDocument[];
  tickets: TicketDocument[];
  /** The plans of the workspace's tickets, from this device's copy of the drive. */
  plans: PlanDocument[];
  workspace: WorkspaceDocument;
  /** The URL's workspace segment. */
  slug: string;
  driveId: string;
  folders: Map<string, { root?: string; tickets?: string }>;
  me: string | undefined;
  role: Role | null;
  roleFor: (address: string) => Role | null;
  writer: TicketWriter | undefined;
  api: IndexApi | undefined;
};

/** The key of any ticket of the workspace (05 "Provisional key"). */
export function keyOf(
  scope: Pick<TicketScope, "projects">,
  ticket: TicketDocument,
) {
  const project = scope.projects.find(
    (p) => p.header.id === ticket.state.global.projectId,
  );
  return ticketKey(
    project?.state.global.key,
    ticket.state.global.number,
    ticket.header.id,
  );
}

/** The sync mode of the repository a tracked ticket syncs with, or null. */
export function syncModeOf(scope: TicketScope): string | null {
  const github = scope.ticket.state.global.github;
  if (github?.tracking !== "TRACKED") return null;
  return (
    scope.project?.state.global.repositories.find(
      (repository) => repository.id === github.repositoryId,
    )?.syncMode ?? null
  );
}

/** What the caller may do on this ticket (04 "Role rules", 05 "Archive and restore"). */
export function permissions(scope: TicketScope) {
  const member = atLeast(scope.role, "member");
  const archived = scope.ticket.state.global.archivedAt != null;
  const projectArchived = scope.project?.state.global.archivedAt != null;
  const edit = member && !archived && !projectArchived;
  return {
    /** Change fields, relations, links and attachments. */
    edit,
    /** Change the title and description: read-only on an `IMPORT` repository's tracked ticket (08 "Sync modes"). */
    editText: edit && syncModeOf(scope) !== "IMPORT",
    comment: scope.role !== null,
    archive: member && !projectArchived,
    admin: atLeast(scope.role, "admin"),
    remove:
      scope.ticket.state.global.github === null &&
      (atLeast(scope.role, "admin") ||
        (scope.me !== undefined &&
          scope.ticket.state.global.createdBy.address?.toLowerCase() ===
            scope.me)),
  };
}

function reduceState(ticket: TicketDocument) {
  return (state: TicketState, action: TicketAction) =>
    Ticket.reducer(
      {
        ...ticket,
        state: { ...ticket.state, global: state },
      },
      action,
    ).state.global;
}

type EditOptions = {
  /** Records a gesture for Undo (05 "Undo"). Default true. */
  undoable?: boolean;
  /** A toast with Undo after the change, as a control's change shows. */
  toast?: string;
};

/** What a refused edit says: a guest's policy refusal names what guests can do (05 "Guests"). */
const refusal = (code: string, role: Role | null) =>
  role === "guest" && code === "DENIED"
    ? t("ticket.guestDenied")
    : errorSentence(code);

/**
 * Dispatches a gesture to the ticket: records it in the journal of changes
 * that didn't apply, records its inverses for Undo, and shows a refusal as a
 * toast with its sentence.
 */
export function useTicketEdit(scope: TicketScope) {
  const { ticket, dispatch } = scope;
  const id = ticket.header.id;
  const revision = ticket.header.revision.global ?? 0;
  const live = useRef(ticket);
  // The newest revision this hook knows: a write's callback reports it
  // before the document re-renders, and an Undo can run in between.
  const seen = useRef(ticket.header.revision.global ?? 0);
  // The same for render: a callback can land after the last render, and
  // canUndo must see it without waiting for the document.
  const [seenRevision, setSeenRevision] = useState(revision);
  const see = useCallback((value: number) => {
    seen.current = Math.max(seen.current, value);
    setSeenRevision(seen.current);
  }, []);
  useEffect(() => {
    live.current = ticket;
  });
  const revisionNow = () =>
    Math.max(live.current.header.revision.global ?? 0, seen.current);
  const stack = useSyncExternalStore(
    (listener) => undoStack.subscribe(listener),
    () => undoStack.snapshot(),
  );
  const top = useMemo(
    () => stack.findLast((g) => g.ticketId === id),
    [stack, id],
  );

  const undo = useCallback(
    async (gesture: Gesture | undefined = undoStack.top(id)) => {
      if (!gesture) return false;
      if (gesture.landing && !(await gesture.landing)) return false;
      if (!canUndo(gesture, revisionNow())) return false;
      const inverses = gesture.inverses(at());
      journal.record(id, inverses);
      let after = gesture.revisionAfter;
      try {
        await new Promise<void>((resolve, reject) =>
          dispatch(
            inverses,
            (errors) => reject(errors[0] ?? new Error("rejected")),
            (document, { rejected }) => {
              after =
                (document as TicketDocument | undefined)?.header.revision
                  .global ?? after + inverses.length;
              if (rejected.length) reject(rejected[0]);
              else resolve();
            },
          ),
        );
      } catch (error) {
        toast.error(errorSentence(errorCodeOf(error as Error)));
        return false;
      }
      see(after);
      undoStack.undone(gesture, after);
      return true;
    },
    [dispatch, id],
  );

  const edit = useCallback(
    async (
      actions: TicketAction | TicketAction[],
      options: EditOptions = {},
    ) => {
      const list = Array.isArray(actions) ? actions : [actions];
      if (list.length === 0) return;
      const before = ticket.state.global;
      const revisionBefore = ticket.header.revision.global ?? 0;
      journal.record(id, list);
      let revisionAfter = revisionBefore + list.length;
      // The Undo step is recorded with the edit, not once its write lands,
      // so ⌘Z right after the edit finds it (05 "Undo"). Until the write
      // lands the step waits; a write that fails drops it.
      const reduce = reduceState(ticket);
      let settle: (landed: boolean) => void = () => undefined;
      const gesture: Gesture = {
        ticketId: id,
        revisionBefore,
        revisionAfter,
        inverses: (now) => inversesOf(before, list, now, reduce),
        landing: new Promise<boolean>((resolve) => (settle = resolve)),
      };
      const recorded =
        options.undoable !== false && gesture.inverses(at()).length > 0;
      if (recorded) undoStack.push(gesture);
      try {
        await new Promise<void>((resolve, reject) =>
          dispatch(
            list,
            (errors) => {
              for (const [i, error] of errors.entries()) {
                const failed =
                  list.find(
                    (a) => a.id === (error as { actionId?: string }).actionId,
                  ) ?? list[i];
                if (failed) journal.fail(failed.id, errorCodeOf(error));
              }
              reject(errors[0] ?? new Error("rejected"));
            },
            (document, { rejected }) => {
              const written = (document as TicketDocument | undefined)?.header
                .revision.global;
              if (written !== undefined) {
                revisionAfter = written;
                see(written);
              }
              if (rejected.length) reject(rejected[0]);
              else resolve();
            },
          ),
        );
      } catch (error) {
        if (recorded) undoStack.remove(gesture);
        settle(false);
        toast.error(refusal(errorCodeOf(error as Error), scope.role));
        throw error;
      }
      if (recorded) undoStack.landed(gesture, revisionAfter);
      settle(true);
      if (!recorded) return;
      if (options.toast) {
        toast(options.toast, {
          duration: 8000,
          action: {
            label: t("ticket.undo"),
            onClick: () => void undo(gesture),
          },
        });
      }
    },
    [dispatch, id, ticket, undo],
  );

  return {
    edit,
    undo,
    canUndo: canUndo(top, Math.max(revision, seenRevision)),
    /** True when a gesture exists but someone changed the ticket after it. */
    undoBlocked:
      top !== undefined && !canUndo(top, Math.max(revision, seenRevision)),
    run: (action: TicketAction) => dispatchAsync(dispatch, action),
  };
}
