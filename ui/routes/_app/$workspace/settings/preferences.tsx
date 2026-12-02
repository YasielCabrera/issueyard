import { createFileRoute } from "@tanstack/react-router";
import { workspaceScreen } from "../../../../lib/workspace-context.js";
import { AccountPreferencesRoute } from "../../../../screens/settings/account-preferences.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/preferences")({
  component: workspaceScreen(
    AccountPreferencesRoute,
    <ScreenPlaceholder screen="settings.preferences" />,
  ),
});
