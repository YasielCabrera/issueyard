import { createFileRoute } from "@tanstack/react-router";
import { MyTicketsScreen } from "../../../screens/views/screens.js";
import { MyTicketsCrumbs } from "../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/my")({
  staticData: { breadcrumb: MyTicketsCrumbs },
  component: MyTicketsScreen,
});
