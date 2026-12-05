import { useDispatch } from "../../../../../../lib/reactor.js";
import { createFileRoute } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useOptionalWorkspace } from "../../../../../../lib/workspace-context.js";
import {
  findTicket,
  type PlanDocument,
} from "../../../../../../lib/workspace.js";
import {
  planBySegment,
  plansOfTicket,
} from "../../../../../../screens/plan/documents.js";
import { PlanScreen } from "../../../../../../screens/plan/page.js";
import { useTicketOperations } from "../../../../../../screens/ticket/activity-view.js";
import { useTicketScope } from "../../../../../../screens/ticket/ticket-panel.js";
import { EmptyState } from "../../../../../../shell/empty-state.js";
import { PlanCrumbs } from "../../../../../../shell/route-crumbs.js";
import { ScreenPlaceholder } from "../../../../../../shell/screen-placeholder.js";
import { t } from "../../../../../../strings/index.js";

export const Route = createFileRoute(
  "/_app/$workspace/ticket/$ticketKey/plans/$planNumber",
)({
  staticData: { breadcrumb: PlanCrumbs },
  component: PlanRoute,
});

function PlanRoute() {
  const data = useOptionalWorkspace();
  const { ticketKey, planNumber } = Route.useParams();
  if (!data) return <ScreenPlaceholder screen="screen.plan" />;
  const ticket = findTicket(ticketKey, data.tickets, data.projects);
  const plan = ticket
    ? planBySegment(plansOfTicket(data.plans, ticket.header.id), planNumber)
    : undefined;
  if (!ticket || !plan)
    return (
      <EmptyState
        icon={SearchX}
        title={t("plan.notFound")}
        description={t("plan.notFound.body")}
      />
    );
  return <Ready key={plan.header.id} ticket={ticket} plan={plan} />;
}

function Ready(props: {
  ticket: NonNullable<ReturnType<typeof findTicket>>;
  plan: PlanDocument;
}) {
  const scope = useTicketScope(props.ticket);
  const [live, dispatch] = useDispatch(props.plan);
  const operations = useTicketOperations(props.plan.header.id);
  return (
    <PlanScreen
      scope={scope}
      plan={(live as PlanDocument | undefined) ?? props.plan}
      dispatch={dispatch as never}
      operations={operations}
      initialEditing={
        new URLSearchParams(window.location.search).get("edit") === "1"
      }
    />
  );
}
