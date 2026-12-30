import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceProjectsRoute } from "../../../../screens/settings/workspace-projects.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/projects")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("projects") },
  component: workspaceScreen("settings.projects", WorkspaceProjectsRoute),
});
