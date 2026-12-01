import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/cycles/$cycleId",
)({
  component: () => <ScreenPlaceholder screen="screen.cycle" />,
});
