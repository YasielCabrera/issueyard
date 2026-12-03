import { createFileRoute } from "@tanstack/react-router";
import { ProjectScreen } from "../../../../../screens/views/screens.js";
import { ProjectViewCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/view/$viewId",
)({
  staticData: { breadcrumb: ProjectViewCrumbs },
  component: SavedProjectView,
});

function SavedProjectView() {
  const { projectKey, viewId } = Route.useParams();
  return <ProjectScreen projectKey={projectKey} viewId={viewId} />;
}
