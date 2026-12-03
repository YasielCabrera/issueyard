import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/devices")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("devices") },
  component: () => <ScreenPlaceholder screen="settings.devices" />,
});
