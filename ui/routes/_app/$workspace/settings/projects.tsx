import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceProjectsRoute } from "../../../../screens/settings/workspace-projects.js";

export const Route = createFileRoute("/_app/$workspace/settings/projects")({
  component: WorkspaceProjectsRoute,
});
