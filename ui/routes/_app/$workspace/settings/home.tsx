import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/home")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("home") },
  component: () => <ScreenPlaceholder screen="settings.home" />,
});
