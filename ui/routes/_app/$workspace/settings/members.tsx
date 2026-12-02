import { createFileRoute } from "@tanstack/react-router";
import { workspaceScreen } from "../../../../lib/workspace-context.js";
import { WorkspaceMembersRoute } from "../../../../screens/settings/workspace-members.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/members")({
  component: workspaceScreen(
    WorkspaceMembersRoute,
    <ScreenPlaceholder screen="settings.members" />,
  ),
});
