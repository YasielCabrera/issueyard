import { createFileRoute } from "@tanstack/react-router";
import { ProjectScope } from "../../../lib/workspace-context.js";
import { LayoutOutlet } from "../../../shell/layout-outlet.js";
import { NotFound } from "../../../shell/not-found.js";
import { ScreenPlaceholder } from "../../../shell/screen-placeholder.js";

// Resolves the project key among the workspace's projects, case-insensitively.
export const Route = createFileRoute("/_app/$workspace/$projectKey")({
  notFoundComponent: NotFound,
  component: ProjectLayout,
});

function ProjectLayout() {
  const { projectKey } = Route.useParams();
  return (
    <ProjectScope projectKey={projectKey}>
      <LayoutOutlet index={<ScreenPlaceholder screen="screen.project" />} />
    </ProjectScope>
  );
}
