import { createFileRoute } from "@tanstack/react-router";
import { ProjectScreen } from "../../../screens/views/screens.js";
import { LayoutOutlet } from "../../../shell/layout-outlet.js";
import { NotFound } from "../../../shell/not-found.js";

// The project's ticket list (its All tab) at its own URL; the key resolves
// against the workspace's projects, else not found.
export const Route = createFileRoute("/_app/$workspace/$projectKey")({
  notFoundComponent: NotFound,
  component: ProjectLayout,
});

function ProjectLayout() {
  const { projectKey } = Route.useParams();
  return <LayoutOutlet index={<ProjectScreen projectKey={projectKey} />} />;
}
