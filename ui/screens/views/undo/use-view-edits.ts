// Runs a view's edit plans (06 "Drag and drop", "Selection and bulk edit")
// with overlays, a result toast and one Undo, and undoes a gesture only
// where its operations are still the newest on the ticket (05 "Undo").
import {
  crossesClosedLine,
  useGitHubStateConfirm,
  type StateChange,
} from "../../ticket/github-state.js";
import { useReactorClient } from "@powerhousedao/reactor-browser";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import type { TicketRow } from "../../../lib/index-api.js";
import { t } from "../../../strings/index.js";
import { useLinkInitiativeProject } from "../../initiatives/new-ticket-pill.js";
import { useRunEdits } from "../data/dispatch.js";
import type { TicketList } from "../data/use-ticket-list.js";
import {
  planBulk,
  type BulkChange,
  type EditPlan,
  type TicketEdit,
} from "../model/edits.js";
import type { Scope } from "../model/groups.js";
import {
  memberName,
  projectById,
  ticketKey,
  type ViewsWorkspace,
} from "../model/workspace.js";
import {
  forgetGesture,
  popGesture,
  pushGesture,
  settleGesture,
} from "./undo-stack.js";
import { unitState, type OperationLike, type UnitState } from "./undo-unit.js";

type OperationReader = {
  read: {
    getOperations(
      documentId: string,
      view?: { scopes: string[] },
      filter?: { sinceRevision?: number },
      paging?: { cursor: string; limit: number },
    ): Promise<{ results: unknown[]; nextCursor?: string | null }>;
  };
};

/** The ticket's global operations from `since` on, from the local reactor. */
export async function readOperations(
  client: OperationReader,
  documentId: string,
  since: number,
): Promise<OperationLike[]> {
  const operations: OperationLike[] = [];
  let cursor = "";
  for (;;) {
    const page = await client.read.getOperations(
      documentId,
      { scopes: ["global"] },
      { sinceRevision: Math.max(0, since) },
      { cursor, limit: 500 },
    );
    operations.push(...(page.results as OperationLike[]));
    if (!page.nextCursor || page.results.length === 0) return operations;
    cursor = page.nextCursor;
  }
}

/** Each edit's state: whether its operations are still the ticket's newest. */
export async function undoStates(
  client: OperationReader,
  edits: readonly TicketEdit[],
): Promise<UnitState[]> {
  return Promise.all(
    edits.map((edit) =>
      readOperations(client, edit.ticketId, edit.row.headOperationIndex)
        .then((ops) =>
          unitState(
            ops,
            edit.actions.map((a) => a.id),
          ),
        )
        .catch((): UnitState => ({ kind: "missing" })),
    ),
  );
}

export function useViewEdits(options: {
  data: ViewsWorkspace;
  list: TicketList;
  scope: Scope;
}) {
  const { data, list, scope } = options;
  const runEdits = useRunEdits();
  const { confirm, dialog } = useGitHubStateConfirm();
  const client = useReactorClient() as unknown as OperationReader | undefined;
  const linkInitiative = useLinkInitiativeProject();
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  const undo = useCallback(
    async (edits: readonly TicketEdit[]) => {
      forgetGesture(edits);
      if (!client) return;
      const states = await undoStates(client, edits);
      const undoable = edits.filter((_, i) => states[i].kind === "newest");
      if (undoable.length) {
        list.overlay(
          undoable.map((e) => ({ row: e.row, operations: e.undo.length })),
        );
        const result = await runEdits(undoable, "undo");
        if (result.failed.length)
          list.dropOverlay(result.failed.map((f) => f.edit.ticketId));
      }
      if (undoable.length === edits.length) return;
      if (edits.length === 1) {
        const state = states[0];
        const by = state.kind === "changed" ? state.by : null;
        toast(
          by
            ? t("views.undo.changedBy", {
                name: memberName(
                  data.members.find((m) => m.address === by),
                  by,
                ),
              })
            : t("views.undo.unavailable"),
        );
        return;
      }
      toast(
        t("views.undo.bulk", {
          done: undoable.length,
          total: edits.length,
          rest: edits.length - undoable.length,
        }),
      );
    },
    [client, data, list, runEdits],
  );

  const runPlan = useCallback(
    async (
      plan: EditPlan,
      message: (done: number, total: number) => string,
    ) => {
      for (const skipped of plan.skipped)
        toast.error(
          skipped.reason.kind === "missingStatus"
            ? t("views.drop.missingStatus", {
                project: skipped.reason.project,
                status: skipped.reason.status,
              })
            : skipped.reason.kind === "missingLabel"
              ? t("views.bulk.missingLabel", {
                  key: ticketKey(skipped.row, data),
                  label: skipped.reason.label,
                })
              : skipped.reason.kind === "otherProjectCycle"
                ? t("views.drop.otherProjectCycle", {
                    key: ticketKey(skipped.row, data),
                  })
                : t("views.drop.notDroppable"),
        );
      if (plan.edits.length === 0) return;
      // One question for the whole gesture when any card would close or
      // reopen its GitHub issue (06 "Selection and bulk edit").
      const changes: StateChange[] = plan.edits.flatMap((e) =>
        e.row.githubNumber != null &&
        crossesClosedLine(e.row.statusCategory, e.patch.statusCategory)
          ? [
              {
                ref: `${e.row.githubRepo ?? ""}#${e.row.githubNumber}`,
                closes:
                  e.patch.statusCategory === "COMPLETED" ||
                  e.patch.statusCategory === "CANCELED",
              },
            ]
          : [],
      );
      // Without a question the gesture is recorded at once, so ⌘Z right after
      // the change finds it.
      if (changes.length && !(await confirm(changes))) return;
      // Every initiative write first links the ticket's project (09 "Tickets and projects").
      const linked = new Map<string, Promise<boolean>>();
      for (const { patch, row } of plan.edits)
        if (
          patch.initiativeId &&
          patch.initiativeId !== row.initiativeId &&
          projectById(data, row.projectId)?.features.initiatives
        ) {
          const pair = `${patch.initiativeId}/${row.projectId}`;
          if (!linked.has(pair))
            linked.set(pair, linkInitiative(patch.initiativeId, row.projectId));
        }
      // Awaited only when a link is pending: otherwise the gesture is
      // recorded in this tick (see above).
      const linkedPairs = linked.size
        ? new Map(
            await Promise.all(
              [...linked].map(async ([pair, ok]) => [pair, await ok] as const),
            ),
          )
        : new Map<string, boolean>();
      const edits = plan.edits.filter(
        ({ patch, row }) =>
          linkedPairs.get(`${patch.initiativeId}/${row.projectId}`) !== false,
      );
      if (edits.length === 0) return;
      list.overlay(
        edits.map((e) => ({
          row: { ...e.row, ...e.patch },
          operations: e.actions.length,
        })),
      );
      setProgress({ done: 0, total: edits.length });
      let settle: (done: TicketEdit[]) => void = () => undefined;
      const gesture = pushGesture(
        edits,
        new Promise<TicketEdit[]>((resolve) => (settle = resolve)),
      );
      const result = await runEdits(edits, "actions", (done) =>
        setProgress({ done, total: edits.length }),
      );
      if (gesture) settleGesture(gesture, result.done);
      settle(result.done);
      setProgress(null);
      if (result.failed.length) {
        list.dropOverlay(result.failed.map((f) => f.edit.ticketId));
        toast.error(t("views.bulk.failed", { count: result.failed.length }), {
          description: [...new Set(result.failed.map((f) => f.reason))].join(
            "; ",
          ),
        });
      }
      if (result.done.length === 0) return;
      const done = result.done;
      toast(message(done.length, edits.length), {
        action: { label: t("views.undo"), onClick: () => void undo(done) },
      });
    },
    [data, list, runEdits, undo, confirm, linkInitiative],
  );

  const apply = useCallback(
    (plan: EditPlan) =>
      runPlan(plan, (done) => {
        const first = plan.edits[0];
        if (done === 1 && first.patch.statusId) {
          const status = data.projects
            .find((p) => p.id === first.row.projectId)
            ?.statuses.find((s) => s.id === first.patch.statusId);
          return t("views.drop.moved", {
            key: ticketKey(first.row, data),
            target: status?.name ?? "",
          });
        }
        return t("views.bulk.updated", { done, total: plan.edits.length });
      }),
    [runPlan, data],
  );

  const bulk = useCallback(
    (rows: readonly TicketRow[], change: BulkChange) =>
      runPlan(
        planBulk(rows, change, scope.kind === "workspace", data),
        (done, total) => t("views.bulk.updated", { done, total }),
      ),
    [runPlan, scope.kind, data],
  );

  /** ⌘Z: undoes the session's newest gesture. */
  const undoLast = useCallback(() => {
    const gesture = popGesture();
    if (!gesture) {
      toast(t("views.undo.nothing"));
      return;
    }
    void gesture.landed.then(async (done) => {
      if (done.length) await undo(done);
      else toast(t("views.undo.nothing"));
    });
  }, [undo]);

  return { apply, bulk, undo, undoLast, progress, setProgress, dialog };
}
