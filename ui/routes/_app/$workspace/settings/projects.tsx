import { createFileRoute } from "@tanstack/react-router";
import { workspaceScreen } from "../../../../lib/workspace-context.js";
import { WorkspaceProjectsRoute } from "../../../../screens/settings/workspace-projects.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/projects")({
  component: workspaceScreen(
    WorkspaceProjectsRoute,
    <ScreenPlaceholder screen="settings.projects" />,
  ),
});
