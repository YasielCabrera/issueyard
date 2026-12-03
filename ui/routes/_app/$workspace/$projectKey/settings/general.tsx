import { createFileRoute } from "@tanstack/react-router";
import { ProjectGeneralRoute } from "../../../../../screens/settings/project-general.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/general",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("general") },
  component: ProjectGeneralRoute,
});
