import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/projects")({
  component: () => <ScreenPlaceholder screen="settings.projects" />,
});
