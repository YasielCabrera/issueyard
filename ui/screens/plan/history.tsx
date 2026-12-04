import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import type {
  ActivityRow,
  ActorRef,
  PlanRevision,
} from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import type { PlanDocument } from "../../lib/workspace.js";
import {
  formatDate,
  formatRelative,
  t,
  type MessageKey,
} from "../../strings/index.js";
import { actorLabel } from "../ticket/activity-view.js";
import type { MarkdownContext } from "../ticket/markdown.js";
import type { TicketScope } from "../ticket/scope.js";
import { usePlanRead } from "./index-reads.js";
import { PlanMarkdown } from "./markdown.js";
import { lineDiff } from "./model.js";

/** Events the History tab lists next to the revisions (07 "Comment panel"). */
const EVENTS: Record<string, MessageKey> = {
  plan_created: "plan.history.created",
  plan_archived: "plan.history.archived",
  plan_restored: "plan.history.restored",
  plan_comments_resolved: "plan.history.resolved",
};

export function actorName(scope: TicketScope, actor: ActorRef) {
  const agent = scope.workspace.state.global.agents.find(
    (a) => a.id === actor.agentId,
  );
  return actorLabel(scope, {
    address: actor.address,
    appKey: agent?.appKey ?? null,
  });
}

type Item =
  | { kind: "revision"; at: string; row: PlanRevision; titleChanged: boolean }
  | { kind: "event"; at: string; row: ActivityRow };

function itemsOf(revisions: PlanRevision[], events: ActivityRow[]): Item[] {
  const items: Item[] = revisions.map((row, index) => ({
    kind: "revision",
    at: row.at,
    row,
    titleChanged:
      revisions[index + 1] !== undefined &&
      revisions[index + 1].title !== row.title,
  }));
  for (const row of events)
    if (EVENTS[row.type] || row.type === "plan_review_status_changed")
      items.push({ kind: "event", at: row.at, row });
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function eventText(row: ActivityRow) {
  if (row.type === "plan_review_status_changed")
    return t(
      row.summary.reviewStatus === "READY"
        ? "plan.history.ready"
        : "plan.history.draft",
    );
  return t(EVENTS[row.type], { count: Number(row.summary.count ?? 0) });
}

/**
 * The History tab: content revisions from the index's `plan_revisions` and
 * plan events from its `activity` rows, newest first (07 "Revision history
 * and restore").
 */
export function HistoryTab(props: {
  scope: TicketScope;
  plan: PlanDocument;
  context: MarkdownContext;
  now: Date;
  canRestore: boolean;
  onRestore: (revision: PlanRevision & { body: string }) => void;
}) {
  const { scope, plan } = props;
  const state = plan.state.global;
  const planId = plan.header.id;
  const workspaceId = scope.workspace.header.id;
  const data = usePlanRead(
    scope.api,
    workspaceId,
    `${planId}:${state.revision}:${state.reviewStatus}:${state.status}`,
    async (api) => {
      const [revisions, events] = await Promise.all([
        api.planRevisions({ workspaceId, planId }),
        api.planActivity({ workspaceId, planId }),
      ]);
      return {
        items: itemsOf(revisions.rows, events.rows),
        newest: revisions.rows[0]?.revision ?? 0,
      };
    },
    (loaded) => loaded.newest >= state.revision,
  );
  const [open, setOpen] = useState<PlanRevision | null>(null);
  if (!data)
    return (
      <p className="text-sm text-muted-foreground">
        {t("plan.history.loading")}
      </p>
    );
  return (
    <ol className="flex flex-col gap-3" data-plan-history="">
      {data.items.map((item) =>
        item.kind === "revision" ? (
          <li
            key={`r${item.row.revision}`}
            data-history-revision={item.row.revision}
            className="flex flex-col gap-0.5 text-xs"
          >
            <button
              type="button"
              className="text-start text-sm font-medium hover:underline"
              onClick={() => setOpen(item.row)}
            >
              {t("plan.history.revision", { revision: item.row.revision })}
            </button>
            <span className="text-muted-foreground">
              {actorName(scope, item.row.actor)} ·{" "}
              <time
                dateTime={item.row.at}
                title={formatDate(new Date(item.row.at), props.now)}
              >
                {formatRelative(new Date(item.row.at), props.now)}
              </time>{" "}
              ·{" "}
              {t("plan.history.chars", {
                added: item.row.charsAdded,
                removed: item.row.charsRemoved,
              })}
            </span>
            {item.titleChanged && (
              <span>
                {t("plan.history.titleChanged", { title: item.row.title })}
              </span>
            )}
            {item.row.restoredFrom != null && (
              <span className="text-muted-foreground">
                {t("plan.history.restoredFrom", {
                  revision: item.row.restoredFrom,
                })}
              </span>
            )}
          </li>
        ) : (
          <li
            key={item.row.id}
            data-history-event={item.row.type}
            className="text-xs text-muted-foreground"
          >
            <span className="text-foreground">
              {actorName(scope, item.row.actor)}
            </span>{" "}
            {eventText(item.row)} ·{" "}
            <time dateTime={item.row.at}>
              {formatRelative(new Date(item.row.at), props.now)}
            </time>
          </li>
        ),
      )}
      {open && (
        <RevisionDialog
          scope={scope}
          plan={plan}
          context={props.context}
          revision={open}
          canRestore={props.canRestore}
          onRestore={props.onRestore}
          onClose={() => setOpen(null)}
        />
      )}
    </ol>
  );
}

/** One revision, rendered read-only, with Compare with current and Restore. */
function RevisionDialog(props: {
  scope: TicketScope;
  plan: PlanDocument;
  context: MarkdownContext;
  revision: PlanRevision;
  canRestore: boolean;
  onRestore: (revision: PlanRevision & { body: string }) => void;
  onClose: () => void;
}) {
  const { scope, plan, revision } = props;
  const state = plan.state.global;
  const workspaceId = scope.workspace.header.id;
  const [comparing, setComparing] = useState(false);
  const full = usePlanRead(
    scope.api,
    workspaceId,
    `${plan.header.id}:r${revision.revision}`,
    async (api) =>
      (
        await api.planRevisions({
          workspaceId,
          planId: plan.header.id,
          revision: revision.revision,
          withBody: true,
          first: 1,
        })
      ).rows[0],
  );
  const body = full?.body ?? null;
  const current = revision.revision === state.revision;
  const archived = state.status === "ARCHIVED";
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("plan.history.revision", { revision: revision.revision })} ·{" "}
            {revision.title}
          </DialogTitle>
          <DialogDescription>
            {archived && !current
              ? t("plan.history.archived.note")
              : actorName(scope, revision.actor)}
          </DialogDescription>
        </DialogHeader>
        {body === null ? (
          <p className="text-sm text-muted-foreground">
            {t("plan.history.loading")}
          </p>
        ) : comparing ? (
          <DiffView before={body} after={state.body} />
        ) : (
          <PlanMarkdown text={body} context={props.context} />
        )}
        <DialogFooter>
          {!current && (
            <Button
              variant="ghost"
              disabled={body === null}
              onClick={() => setComparing((value) => !value)}
            >
              {comparing
                ? t("plan.history.showRevision")
                : t("plan.history.compare")}
            </Button>
          )}
          {!current && props.canRestore && (
            <Button
              disabled={body === null || archived}
              onClick={() => {
                if (body === null) return;
                props.onRestore({ ...revision, body });
                props.onClose();
              }}
            >
              {t("plan.history.restore")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A line diff, removed lines then added ones (07 "Compare"). */
export function DiffView(props: { before: string; after: string }) {
  return (
    <pre
      data-plan-diff=""
      className="max-h-[60vh] overflow-auto rounded-md bg-muted p-2 text-xs"
    >
      {lineDiff(props.before, props.after).map((line, index) => (
        <div
          key={index}
          data-diff={line.kind}
          className={cn(
            line.kind === "removed" && "bg-destructive/10 line-through",
            line.kind === "added" && "bg-primary/10",
          )}
        >
          {line.kind === "removed" ? "− " : line.kind === "added" ? "+ " : "  "}
          {line.text}
        </div>
      ))}
    </pre>
  );
}
