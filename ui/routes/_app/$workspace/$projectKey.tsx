import { createFileRoute } from "@tanstack/react-router";
import { ProjectScope } from "../../../lib/workspace-context.js";
import { ProjectScreen } from "../../../screens/views/screens.js";
import { LayoutOutlet } from "../../../shell/layout-outlet.js";
import { NotFound } from "../../../shell/not-found.js";
import { ProjectViewCrumbs } from "../../../shell/route-crumbs.js";

// Resolves the project key among the workspace's projects, case-insensitively,
// else not found. At its own URL it shows the project's list and board (its
// All tab).
export const Route = createFileRoute("/_app/$workspace/$projectKey")({
  staticData: { breadcrumb: ProjectViewCrumbs },
  notFoundComponent: NotFound,
  component: ProjectLayout,
});

function ProjectLayout() {
  const { projectKey } = Route.useParams();
  return (
    <ProjectScope projectKey={projectKey}>
      <LayoutOutlet index={<ProjectScreen projectKey={projectKey} />} />
    </ProjectScope>
  );
}
