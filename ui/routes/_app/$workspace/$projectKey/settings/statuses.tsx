import { createFileRoute } from "@tanstack/react-router";
import { ProjectStatusesRoute } from "../../../../../screens/settings/project-statuses.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/statuses",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("statuses") },
  component: ProjectStatusesRoute,
});
