import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceInvitesRoute } from "../../../../screens/settings/workspace-invites.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/invites")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("invites") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.invites" />;
  return <WorkspaceInvitesRoute />;
}
