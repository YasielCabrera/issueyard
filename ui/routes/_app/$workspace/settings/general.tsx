import { createFileRoute } from "@tanstack/react-router";
import { workspaceScreen } from "../../../../lib/workspace-context.js";
import { WorkspaceGeneralRoute } from "../../../../screens/settings/workspace-general.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/general")({
  component: workspaceScreen(
    WorkspaceGeneralRoute,
    <ScreenPlaceholder screen="settings.general" />,
  ),
});
