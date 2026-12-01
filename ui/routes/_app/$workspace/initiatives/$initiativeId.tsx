import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/initiatives/$initiativeId",
)({
  component: () => <ScreenPlaceholder screen="screen.initiative" />,
});
