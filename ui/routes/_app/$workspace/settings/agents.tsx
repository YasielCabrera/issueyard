import { createFileRoute } from "@tanstack/react-router";
import { AgentsRoute } from "../../../../screens/settings/agents/route.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/agents")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("agents") },
  component: AgentsRoute,
});
