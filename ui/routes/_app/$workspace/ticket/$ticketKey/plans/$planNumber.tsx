import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../../shell/screen-placeholder.js";

export const Route = createFileRoute(
  "/_app/$workspace/ticket/$ticketKey/plans/$planNumber",
)({
  component: () => <ScreenPlaceholder screen="screen.plan" />,
});
