import { createFileRoute } from "@tanstack/react-router";
import { ProjectStatusesRoute } from "../../../../../screens/settings/project-statuses.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/statuses",
)({
  component: ProjectStatusesRoute,
});
