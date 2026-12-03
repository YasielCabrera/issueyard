import { createFileRoute } from "@tanstack/react-router";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/invites")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("invites") },
  component: () => <ScreenPlaceholder screen="settings.invites" />,
});
