import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../../lib/workspace-context.js";
import { TicketPage } from "../../../../../screens/ticket/ticket-panel.js";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";
import { TicketCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/ticket/$ticketKey/")({
  staticData: { breadcrumb: TicketCrumbs },
  component: TicketRoute,
});

function TicketRoute() {
  const { ticketKey } = Route.useParams();
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="screen.ticket" />;
  return <TicketPage ticketKey={ticketKey} />;
}
