import { createFileRoute } from "@tanstack/react-router";
import { AccountAboutRoute } from "../../../../screens/settings/account-about.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/about")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("about") },
  component: workspaceScreen("settings.about", AccountAboutRoute),
});
