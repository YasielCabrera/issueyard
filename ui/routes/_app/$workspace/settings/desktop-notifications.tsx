import { createFileRoute } from "@tanstack/react-router";
import { DesktopNotifications } from "../../../../screens/settings/desktop-notifications.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/settings/desktop-notifications",
)({
  staticData: { breadcrumb: workspaceSettingsCrumbs("desktop-notifications") },
  component: DesktopNotifications,
});
