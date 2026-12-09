import { createFileRoute } from "@tanstack/react-router";
import { AllIssuesScreen } from "../../../../../screens/views/screens.js";
import { AllIssuesCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/all/view/$viewId")({
  staticData: { breadcrumb: AllIssuesCrumbs },
  component: SavedWorkspaceView,
});

function SavedWorkspaceView() {
  const { viewId } = Route.useParams();
  return <AllIssuesScreen viewId={viewId} />;
}
