import { createFileRoute } from "@tanstack/react-router";
import { ProjectFeaturesRoute } from "../../../../../screens/settings/project-features.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/settings/features",
)({
  component: ProjectFeaturesRoute,
});
