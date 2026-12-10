import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { MyAgentsRoute } from "../../../../screens/settings/agents/route.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/my-agents")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("my-agents") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.myAgents" />;
  return <MyAgentsRoute />;
}
