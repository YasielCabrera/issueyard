import { createFileRoute } from "@tanstack/react-router";
import { TicketPage } from "../../../../../screens/ticket/ticket-panel.js";

export const Route = createFileRoute("/_app/$workspace/ticket/$ticketKey/")({
  component: TicketRoute,
});

function TicketRoute() {
  const { ticketKey } = Route.useParams();
  return <TicketPage ticketKey={ticketKey} />;
}
