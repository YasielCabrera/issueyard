import { createFileRoute } from "@tanstack/react-router";
import { workspaceScreen } from "../../../../lib/workspace-context.js";
import { AccountAboutRoute } from "../../../../screens/settings/account-about.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";

export const Route = createFileRoute("/_app/$workspace/settings/about")({
  component: workspaceScreen(
    AccountAboutRoute,
    <ScreenPlaceholder screen="settings.about" />,
  ),
});
