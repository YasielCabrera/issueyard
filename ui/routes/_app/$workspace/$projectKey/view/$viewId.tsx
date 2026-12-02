import { createFileRoute } from "@tanstack/react-router";
import { ProjectScreen } from "../../../../../screens/views/screens.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/view/$viewId",
)({
  component: SavedProjectView,
});

function SavedProjectView() {
  const { projectKey, viewId } = Route.useParams();
  return <ProjectScreen projectKey={projectKey} viewId={viewId} />;
}
