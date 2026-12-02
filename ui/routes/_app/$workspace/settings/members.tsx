import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceMembersRoute } from "../../../../screens/settings/workspace-members.js";

export const Route = createFileRoute("/_app/$workspace/settings/members")({
  component: WorkspaceMembersRoute,
});
