import { createFileRoute } from "@tanstack/react-router";
import { ProjectLabelsRoute } from "../../../../../screens/settings/project-labels.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/labels",
)({
  component: ProjectLabelsRoute,
});
