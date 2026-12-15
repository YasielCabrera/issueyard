import { useDispatch } from "../../lib/reactor.js";
import { Settings } from "lucide-react";
import { Failure } from "../../components/failure.js";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import { paths, useGo } from "../../lib/links.js";
import { syncFailure } from "../../lib/sync-failure.js";
import type { findIssue } from "../../lib/workspace.js";
import { type PlanDocument } from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { formatDate, formatDateTime, t } from "../../strings/index.js";
import { plansOfIssue } from "../plan/documents.js";
import { PlanScreen } from "../plan/page.js";
import { useIssueOperations } from "../issue/activity-view.js";
import { keyOf } from "../issue/scope.js";
import { IssueDetail } from "../issue/issue-detail.js";
import { useIssueScope } from "../issue/issue-panel.js";
import type { InboxItem } from "./api.js";
import { field, memberName } from "./format.js";

/** What the detail pane shows of an item (11 "What each type stores and opens"). */
export function InboxDetail(props: {
  item: InboxItem;
  onOpenPage?: () => void;
}) {
  const { item } = props;
  switch (item.type) {
    case "SYNC_ERROR":
      return <SyncError item={item} />;
    case "FORGED_OPERATION":
      return <Forged item={item} />;
    case "SYNC_STUCK":
      return <Stuck item={item} />;
    default:
      return opensPlan(item) ? (
        <PlanItem item={item} />
      ) : (
        <IssueItem item={item} />
      );
  }
}

/** The plan view, rather than the issue, for plan events, plan mentions and a lost plan edit. */
const opensPlan = (item: InboxItem) =>
  !!item.planId &&
  (item.type === "PLAN_READY" ||
    item.type === "PLAN_COMMENTED" ||
    (item.type === "MENTIONED" && String(item.payload.in).startsWith("plan")) ||
    (item.type === "EDIT_NOT_APPLIED" && item.payload.target === "plan"));

function Gone() {
  return (
    <EmptyState
      art="lost"
      size="md"
      title={t("inbox.detail.gone")}
      description=""
    />
  );
}

function IssueItem(props: { item: InboxItem }) {
  const { issues } = useWorkspace();
  const issue = props.item.issueId
    ? issues.find((x) => x.header.id === props.item.issueId)
    : undefined;
  if (!issue) return <Gone />;
  return <Issue key={props.item.id} issue={issue} item={props.item} />;
}

function Issue(props: {
  issue: NonNullable<ReturnType<typeof findIssue>>;
  item: InboxItem;
}) {
  const scope = useIssueScope(props.issue);
  const operations = useIssueOperations(props.issue.header.id);
  const { preferences, set } = useAccountPreferences();
  const { item } = props;
  const inDescription =
    item.type === "MENTIONED" && item.payload.in === "description";
  return (
    <div
      data-slot="inbox-issue"
      className="mx-auto w-full max-w-3xl px-4 pb-6 @lg/pane:px-8"
    >
      <IssueDetail
        scope={scope}
        container="page"
        operations={operations}
        activityOrder={preferences["issue.activityOrder"] ?? "oldest"}
        onActivityOrderChange={(order) =>
          void set("issue.activityOrder", order)
        }
        focus={{
          commentId: item.commentId ?? undefined,
          description: inDescription || undefined,
          unapplied: item.type === "EDIT_NOT_APPLIED" || undefined,
        }}
      />
    </div>
  );
}

function PlanItem(props: { item: InboxItem }) {
  const data = useWorkspace();
  const issue = props.item.issueId
    ? data.issues.find((x) => x.header.id === props.item.issueId)
    : undefined;
  const plan = issue
    ? plansOfIssue(data.plans, issue.header.id).find(
        (p) => p.header.id === props.item.planId,
      )
    : undefined;
  if (!issue || !plan) return <Gone />;
  return (
    <Plan
      key={props.item.id}
      issue={issue}
      plan={plan}
      commentId={props.item.commentId ?? undefined}
    />
  );
}

function Plan(props: {
  issue: NonNullable<ReturnType<typeof findIssue>>;
  plan: PlanDocument;
  commentId: string | undefined;
}) {
  const scope = useIssueScope(props.issue);
  const [live, dispatch] = useDispatch(props.plan);
  const operations = useIssueOperations(props.plan.header.id);
  return (
    <PlanScreen
      scope={scope}
      plan={live ?? props.plan}
      dispatch={dispatch}
      operations={operations}
      focusCommentId={props.commentId}
      embedded
    />
  );
}

function SyncError(props: { item: InboxItem }) {
  const data = useWorkspace();
  const go = useGo();
  const { item } = props;
  const key =
    item.projectKey ??
    data.projects.find((p) => p.header.id === item.projectId)?.state.global.key;
  const repository = field(item.payload, "repository");
  const failure = syncFailure(field(item.payload, "error"));
  return (
    <div className="mx-auto max-w-xl p-6">
      <Failure
        key={item.id}
        size="page"
        title={t("inbox.detail.syncError", { repository })}
        text={`${failure.title} ${failure.text}`}
        details={
          failure.raw === undefined
            ? undefined
            : [
                [t("failure.error"), failure.raw],
                [t("github.syncError.repository"), repository],
                [t("failure.time"), formatDateTime(item.createdAt)],
              ]
        }
        action={
          key && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                go(paths.projectSettings(data.slug, key, "repositories"))
              }
            >
              <Settings aria-hidden />
              {t("inbox.detail.syncError.open")}
            </Button>
          )
        }
      />
    </div>
  );
}

function Forged(props: { item: InboxItem }) {
  const data = useWorkspace();
  const go = useGo();
  const { item } = props;
  const issue = item.issueId
    ? data.issues.find((x) => x.header.id === item.issueId)
    : undefined;
  const key = issue ? keyOf({ projects: data.projects }, issue) : undefined;
  return (
    <div className="mx-auto max-w-xl space-y-3 p-6">
      <h2 className="text-lg font-semibold">{t("inbox.detail.forged")}</h2>
      <p className="text-sm text-muted-foreground">
        {t("inbox.detail.forged.body", {
          operation: field(item.payload, "operationType"),
          document: key ?? field(item.payload, "documentType"),
          signer: `${memberName(item.actor.address, { members: data.workspace.state.global.members, projects: [] })} (${item.actor.label ?? ""}) · ${formatDate(item.createdAt)}`,
        })}
      </p>
      {key && (
        <Button
          variant="outline"
          onClick={() => go(paths.issue(data.slug, key))}
        >
          {t("inbox.detail.forged.open")}
        </Button>
      )}
    </div>
  );
}

function Stuck(props: { item: InboxItem }) {
  const { item } = props;
  const data = useWorkspace();
  const issue = item.issueId
    ? data.issues.find((x) => x.header.id === item.issueId)
    : undefined;
  return (
    <div className="mx-auto max-w-xl space-y-3 p-6">
      <h2 className="text-lg font-semibold">
        {t("inbox.detail.stuck", {
          issue: issue
            ? keyOf({ projects: data.projects }, issue)
            : (item.issueKey ?? ""),
        })}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("inbox.detail.stuck.since", {
          time: formatDate(field(item.payload, "since") || item.createdAt),
        })}
      </p>
      <p className="text-sm">{t("inbox.detail.stuck.admins")}</p>
    </div>
  );
}
