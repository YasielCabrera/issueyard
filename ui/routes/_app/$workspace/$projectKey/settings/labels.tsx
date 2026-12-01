import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/labels",
)({
  component: () => <ScreenPlaceholder screen="settings.labels" />,
});
