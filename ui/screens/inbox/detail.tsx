import { useDispatch } from "@powerhousedao/reactor-browser";
import { SearchX } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import { paths, useGo } from "../../lib/links.js";
import type { findTicket } from "../../lib/workspace.js";
import { type PlanDocument } from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { formatDate, t } from "../../strings/index.js";
import { plansOfTicket } from "../plan/documents.js";
import { PlanScreen } from "../plan/page.js";
import { useTicketOperations } from "../ticket/activity-view.js";
import { keyOf } from "../ticket/scope.js";
import { TicketDetail } from "../ticket/ticket-detail.js";
import { useTicketScope } from "../ticket/ticket-panel.js";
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
        <TicketItem item={item} />
      );
  }
}

/** The plan view, rather than the ticket, for plan events, plan mentions and a lost plan edit. */
const opensPlan = (item: InboxItem) =>
  !!item.planId &&
  (item.type === "PLAN_READY" ||
    item.type === "PLAN_COMMENTED" ||
    (item.type === "MENTIONED" && String(item.payload.in).startsWith("plan")) ||
    (item.type === "EDIT_NOT_APPLIED" && item.payload.target === "plan"));

function Gone() {
  return (
    <EmptyState icon={SearchX} title={t("inbox.detail.gone")} description="" />
  );
}

function TicketItem(props: { item: InboxItem }) {
  const { tickets } = useWorkspace();
  const ticket = props.item.ticketId
    ? tickets.find((x) => x.header.id === props.item.ticketId)
    : undefined;
  if (!ticket) return <Gone />;
  return <Ticket key={props.item.id} ticket={ticket} item={props.item} />;
}

function Ticket(props: {
  ticket: NonNullable<ReturnType<typeof findTicket>>;
  item: InboxItem;
}) {
  const scope = useTicketScope(props.ticket);
  const operations = useTicketOperations(props.ticket.header.id);
  const { preferences, set } = useAccountPreferences();
  const { item } = props;
  const inDescription =
    item.type === "MENTIONED" && item.payload.in === "description";
  return (
    <TicketDetail
      scope={scope}
      container="page"
      operations={operations}
      activityOrder={preferences["ticket.activityOrder"] ?? "oldest"}
      onActivityOrderChange={(order) => void set("ticket.activityOrder", order)}
      focus={{
        commentId: item.commentId ?? undefined,
        description: inDescription || undefined,
        unapplied: item.type === "EDIT_NOT_APPLIED" || undefined,
      }}
    />
  );
}

function PlanItem(props: { item: InboxItem }) {
  const data = useWorkspace();
  const ticket = props.item.ticketId
    ? data.tickets.find((x) => x.header.id === props.item.ticketId)
    : undefined;
  const plan = ticket
    ? plansOfTicket(data.plans, ticket.header.id).find(
        (p) => p.header.id === props.item.planId,
      )
    : undefined;
  if (!ticket || !plan) return <Gone />;
  return (
    <Plan
      key={props.item.id}
      ticket={ticket}
      plan={plan}
      commentId={props.item.commentId ?? undefined}
    />
  );
}

function Plan(props: {
  ticket: NonNullable<ReturnType<typeof findTicket>>;
  plan: PlanDocument;
  commentId: string | undefined;
}) {
  const scope = useTicketScope(props.ticket);
  const [live, dispatch] = useDispatch(props.plan);
  const operations = useTicketOperations(props.plan.header.id);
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
  return (
    <div className="mx-auto max-w-xl space-y-3 p-6">
      <h2 className="text-lg font-semibold">
        {t("inbox.detail.syncError", {
          repository: field(item.payload, "repository"),
        })}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("inbox.detail.syncError.body", {
          error: field(item.payload, "error"),
        })}
      </p>
      {key && (
        <Button
          variant="outline"
          onClick={() =>
            go(paths.projectSettings(data.slug, key, "repositories"))
          }
        >
          {t("inbox.detail.syncError.open")}
        </Button>
      )}
    </div>
  );
}

function Forged(props: { item: InboxItem }) {
  const data = useWorkspace();
  const go = useGo();
  const { item } = props;
  const ticket = item.ticketId
    ? data.tickets.find((x) => x.header.id === item.ticketId)
    : undefined;
  const key = ticket ? keyOf({ projects: data.projects }, ticket) : undefined;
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
          onClick={() => go(paths.ticket(data.slug, key))}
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
  const ticket = item.ticketId
    ? data.tickets.find((x) => x.header.id === item.ticketId)
    : undefined;
  return (
    <div className="mx-auto max-w-xl space-y-3 p-6">
      <h2 className="text-lg font-semibold">
        {t("inbox.detail.stuck", {
          ticket: ticket
            ? keyOf({ projects: data.projects }, ticket)
            : (item.ticketKey ?? ""),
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
