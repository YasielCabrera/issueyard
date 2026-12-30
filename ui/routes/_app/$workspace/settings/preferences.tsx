import { createFileRoute } from "@tanstack/react-router";
import { AccountPreferencesRoute } from "../../../../screens/settings/account-preferences.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/preferences")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("preferences") },
  component: workspaceScreen("settings.preferences", AccountPreferencesRoute),
});
