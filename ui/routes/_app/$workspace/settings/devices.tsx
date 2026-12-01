import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/devices")({
  component: () => <ScreenPlaceholder screen="settings.devices" />,
});
