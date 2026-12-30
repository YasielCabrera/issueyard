import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceProfileRoute } from "../../../../screens/settings/workspace-profile.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/profile")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("profile") },
  component: workspaceScreen("settings.profile", WorkspaceProfileRoute),
});
