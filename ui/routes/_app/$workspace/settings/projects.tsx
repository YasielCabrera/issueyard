import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceProjectsRoute } from "../../../../screens/settings/workspace-projects.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/projects")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("projects") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.projects" />;
  return <WorkspaceProjectsRoute />;
}
