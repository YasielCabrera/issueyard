import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceMembersRoute } from "../../../../screens/settings/workspace-members.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/members")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("members") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.members" />;
  return <WorkspaceMembersRoute />;
}
