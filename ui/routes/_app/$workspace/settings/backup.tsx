import { createFileRoute } from "@tanstack/react-router";
import { AccountBackupRoute } from "../../../../screens/settings/account-backup.js";
import { workspaceScreen } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/backup")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("backup") },
  component: workspaceScreen("settings.backup", AccountBackupRoute),
});
