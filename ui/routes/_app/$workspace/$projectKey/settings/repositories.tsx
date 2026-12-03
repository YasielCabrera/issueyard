import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";
import { projectSettingsCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/repositories",
)({
  staticData: { breadcrumb: projectSettingsCrumbs("repositories") },
  component: () => <ScreenPlaceholder screen="settings.repositories" />,
});
