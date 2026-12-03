import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceGeneralRoute } from "../../../../screens/settings/workspace-general.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/general")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("general") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.general" />;
  return <WorkspaceGeneralRoute />;
}
