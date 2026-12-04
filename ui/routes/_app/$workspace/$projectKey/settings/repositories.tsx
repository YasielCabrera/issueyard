import { createFileRoute } from "@tanstack/react-router";
import { ProjectRepositoriesRoute } from "../../../../../screens/settings/project-repositories.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/repositories",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("repositories") },
  component: ProjectRepositoriesRoute,
});
