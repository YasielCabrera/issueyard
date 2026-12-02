import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceGeneralRoute } from "../../../../screens/settings/workspace-general.js";

export const Route = createFileRoute("/_app/$workspace/settings/general")({
  component: WorkspaceGeneralRoute,
});
