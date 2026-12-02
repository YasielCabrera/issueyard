import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { AccountPreferencesRoute } from "../../../../screens/settings/account-preferences.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/preferences")({
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.preferences" />;
  return <AccountPreferencesRoute />;
}
