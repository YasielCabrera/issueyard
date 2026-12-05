import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceNotificationsRoute } from "../../../../screens/settings/workspace-notifications.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/notifications")(
  {
    staticData: { breadcrumb: workspaceSettingsCrumbs("notifications") },
    component: NotificationsPage,
  },
);

function NotificationsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.notifications" />;
  return <WorkspaceNotificationsRoute />;
}
