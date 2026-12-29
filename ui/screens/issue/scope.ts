import { useDocumentCache } from "@powerhousedao/reactor-browser";
import { Issue } from "document-models/issue";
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
  issueKey,
  type PlanDocument,
  type ProjectDocument,
  type Role,
  type IssueAction,
  type IssueDocument,
  type IssueState,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { useJournal } from "./journal.js";
import { canUndo, inversesOf, undoStack, type Gesture } from "./undo.js";
import type { IssueWriter } from "./writer.js";

/** Everything an issue screen reads: the issue, its workspace and the caller. */
export type IssueScope = {
  issue: IssueDocument;
  dispatch: Dispatch<IssueAction>;
  project: ProjectDocument | undefined;
  projects: ProjectDocument[];
  issues: IssueDocument[];
  /** The plans of the workspace's issues, from this device's copy of the drive. */
  plans: PlanDocument[];
  workspace: WorkspaceDocument;
  /** The URL's workspace segment. */
  slug: string;
  driveId: string;
  folders: Map<string, { root?: string; issues?: string }>;
  me: string | undefined;
  role: Role | null;
  roleFor: (address: string) => Role | null;
  writer: IssueWriter | undefined;
  api: IndexApi | undefined;
};

/** The key of any issue of the workspace (05 "Provisional key"). */
export function keyOf(
  scope: Pick<IssueScope, "projects">,
  issue: IssueDocument,
) {
  const project = scope.projects.find(
    (p) => p.header.id === issue.state.global.projectId,
  );
  return issueKey(
    project?.state.global.key,
    issue.state.global.number,
    issue.header.id,
  );
}

/** The sync mode of the repository a tracked issue syncs with, or null. */
export function syncModeOf(scope: IssueScope): string | null {
  const github = scope.issue.state.global.github;
  if (github?.tracking !== "TRACKED") return null;
  return (
    scope.project?.state.global.repositories.find(
      (repository) => repository.id === github.repositoryId,
    )?.syncMode ?? null
  );
}

/** What the caller may do on this issue (04 "Role rules", 05 "Archive and restore"). */
export function permissions(scope: IssueScope) {
  const member = atLeast(scope.role, "member");
  const archived = scope.issue.state.global.archivedAt != null;
  const projectArchived = scope.project?.state.global.archivedAt != null;
  const edit = member && !archived && !projectArchived;
  return {
    /** Change fields, relations, links and attachments. */
    edit,
    /** Change the title and description: read-only on an `IMPORT` repository's tracked issue (08 "Sync modes"). */
    editText: edit && syncModeOf(scope) !== "IMPORT",
    comment: scope.role !== null,
    archive: member && !projectArchived,
    admin: atLeast(scope.role, "admin"),
    remove:
      scope.issue.state.global.github === null &&
      (atLeast(scope.role, "admin") ||
        (scope.me !== undefined &&
          scope.issue.state.global.createdBy.address?.toLowerCase() ===
            scope.me)),
  };
}

function reduceState(issue: IssueDocument) {
  return (state: IssueState, action: IssueAction) =>
    Issue.reducer(
      {
        ...issue,
        state: { ...issue.state, global: state },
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
    ? t("issue.guestDenied")
    : errorSentence(code);

/**
 * Dispatches a gesture to the issue: records it in the journal of changes
 * that didn't apply, records its inverses for Undo, and shows a refusal as a
 * toast with its sentence.
 */
export function useIssueEdit(scope: IssueScope) {
  const journal = useJournal();
  const { issue, dispatch } = scope;
  const id = issue.header.id;
  const revision = issue.header.revision.global ?? 0;
  const live = useRef(issue);
  // The newest revision this hook knows: a write's callback reports it
  // before the document re-renders, and an Undo can run in between.
  const seen = useRef(issue.header.revision.global ?? 0);
  // The same for render: a callback can land after the last render, and
  // canUndo must see it without waiting for the document.
  const [seenRevision, setSeenRevision] = useState(revision);
  // The write receipt can arrive before the final subscription event. If
  // the event was missed, reread the acknowledged document once. Never
  // dispatch it again or substitute an optimistic state for the receipt.
  const cache = useDocumentCache();
  useEffect(() => {
    if (!cache || revision >= seenRevision) return;
    const timer = setTimeout(() => {
      void cache.get(id, true).catch(() => undefined);
    }, 1000);
    return () => clearTimeout(timer);
  }, [cache, id, revision, seenRevision]);
  const see = useCallback((value: number) => {
    seen.current = Math.max(seen.current, value);
    setSeenRevision(seen.current);
  }, []);
  useEffect(() => {
    live.current = issue;
  });
  const revisionNow = () =>
    Math.max(live.current.header.revision.global ?? 0, seen.current);
  const stack = useSyncExternalStore(
    (listener) => undoStack.subscribe(listener),
    () => undoStack.snapshot(),
  );
  const top = useMemo(
    () => stack.findLast((g) => g.issueId === id),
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
                (document as IssueDocument | undefined)?.header.revision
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
    [dispatch, id, see, journal],
  );

  const edit = useCallback(
    async (actions: IssueAction | IssueAction[], options: EditOptions = {}) => {
      const list = Array.isArray(actions) ? actions : [actions];
      if (list.length === 0) return;
      const before = issue.state.global;
      const revisionBefore = issue.header.revision.global ?? 0;
      journal.record(id, list);
      let revisionAfter = revisionBefore + list.length;
      // The Undo step is recorded with the edit, not once its write lands,
      // so ⌘Z right after the edit finds it (05 "Undo"). Until the write
      // lands the step waits; a write that fails drops it.
      const reduce = reduceState(issue);
      let settle: (landed: boolean) => void = () => undefined;
      const gesture: Gesture = {
        issueId: id,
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
              const written = (document as IssueDocument | undefined)?.header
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
            label: t("issue.undo"),
            onClick: () => void undo(gesture),
          },
        });
      }
    },
    [dispatch, id, issue, undo, see, scope.role, journal],
  );

  return {
    edit,
    undo,
    canUndo: canUndo(top, Math.max(revision, seenRevision)),
    /** True when a gesture exists but someone changed the issue after it. */
    undoBlocked:
      top !== undefined && !canUndo(top, Math.max(revision, seenRevision)),
    run: (action: IssueAction) => dispatchAsync(dispatch, action),
  };
}
