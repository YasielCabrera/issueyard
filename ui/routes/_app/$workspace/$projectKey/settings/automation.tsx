import { createFileRoute } from "@tanstack/react-router";
import { ProjectAutomationRoute } from "../../../../../screens/settings/project-automation.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/automation",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("automation") },
  component: ProjectAutomationRoute,
});
