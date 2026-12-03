import { createFileRoute } from "@tanstack/react-router";
import { AllTicketsScreen } from "../../../../../screens/views/screens.js";
import { AllTicketsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/all/view/$viewId")({
  staticData: { breadcrumb: AllTicketsCrumbs },
  component: SavedWorkspaceView,
});

function SavedWorkspaceView() {
  const { viewId } = Route.useParams();
  return <AllTicketsScreen viewId={viewId} />;
}
