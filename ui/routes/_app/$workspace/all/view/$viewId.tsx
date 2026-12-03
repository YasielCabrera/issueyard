import { createFileRoute } from "@tanstack/react-router";
import { AllTicketsScreen } from "../../../../../screens/views/screens.js";

export const Route = createFileRoute("/_app/$workspace/all/view/$viewId")({
  component: SavedWorkspaceView,
});

function SavedWorkspaceView() {
  const { viewId } = Route.useParams();
  return <AllTicketsScreen viewId={viewId} />;
}
