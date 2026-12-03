import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/settings/desktop-notifications",
)({
  staticData: { breadcrumb: workspaceSettingsCrumbs("desktop-notifications") },
  component: () => <ScreenPlaceholder screen="settings.desktopNotifications" />,
});
