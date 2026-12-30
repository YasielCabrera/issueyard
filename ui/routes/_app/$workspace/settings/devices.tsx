import { createFileRoute } from "@tanstack/react-router";
import { AccountDevicesRoute } from "../../../../screens/settings/account-devices.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/devices")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("devices") },
  component: workspaceScreen("settings.devices", AccountDevicesRoute),
});
