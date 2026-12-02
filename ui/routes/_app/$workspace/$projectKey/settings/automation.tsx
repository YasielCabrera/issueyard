import { createFileRoute } from "@tanstack/react-router";
import { ProjectAutomationRoute } from "../../../../../screens/settings/project-automation.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/automation",
)({
  component: ProjectAutomationRoute,
});
