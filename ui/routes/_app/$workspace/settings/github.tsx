import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceGitHubRoute } from "../../../../screens/settings/workspace-github.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/github")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("github") },
  component: WorkspaceGitHubRoute,
});
