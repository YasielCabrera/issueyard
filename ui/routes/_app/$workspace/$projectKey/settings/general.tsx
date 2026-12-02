import { createFileRoute } from "@tanstack/react-router";
import { ProjectGeneralRoute } from "../../../../../screens/settings/project-general.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/general",
)({
  component: ProjectGeneralRoute,
});
