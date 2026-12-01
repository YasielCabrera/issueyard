import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/home")({
  component: () => <ScreenPlaceholder screen="settings.home" />,
});
