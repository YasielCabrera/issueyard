import { createFileRoute } from "@tanstack/react-router";
import { ProjectLabelsRoute } from "../../../../../screens/settings/project-labels.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/labels",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("labels") },
  component: ProjectLabelsRoute,
});
