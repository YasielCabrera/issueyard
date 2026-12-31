import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceGeneralRoute } from "../../../../screens/settings/workspace-general.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/general")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("general") },
  component: workspaceScreen("settings.general", WorkspaceGeneralRoute),
});
