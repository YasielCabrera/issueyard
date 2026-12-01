import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/$dashboardId",
)({
  component: () => <ScreenPlaceholder screen="screen.dashboard" />,
});
