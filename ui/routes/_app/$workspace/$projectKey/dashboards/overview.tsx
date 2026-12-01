import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/overview",
)({
  component: () => <ScreenPlaceholder screen="screen.overview" />,
});
