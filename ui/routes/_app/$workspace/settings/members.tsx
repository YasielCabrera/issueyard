import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceMembersRoute } from "../../../../screens/settings/workspace-members.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/members")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("members") },
  component: workspaceScreen("settings.members", WorkspaceMembersRoute),
});
