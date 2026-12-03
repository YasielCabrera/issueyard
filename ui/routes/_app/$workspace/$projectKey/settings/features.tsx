import { createFileRoute } from "@tanstack/react-router";
import { ProjectFeaturesRoute } from "../../../../../screens/settings/project-features.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/features",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("features") },
  component: ProjectFeaturesRoute,
});
