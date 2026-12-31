import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceInvitesRoute } from "../../../../screens/settings/workspace-invites.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/invites")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("invites") },
  component: workspaceScreen("settings.invites", WorkspaceInvitesRoute),
});
