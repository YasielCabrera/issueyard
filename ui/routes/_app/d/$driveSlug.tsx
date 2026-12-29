import { options } from "@powerhousedao/connect/routes/_app/d/$driveSlug";
import { useDrives } from "@powerhousedao/reactor-browser";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAccount } from "../../../lib/account.js";
import { loadedDrivePath } from "../../../lib/organization-route.js";
import {
  filesOfType,
  useDriveFiles,
  WORKSPACE_TYPE,
} from "../../../lib/workspace.js";
import { NotFound } from "../../../shell/not-found.js";

// A workspace drive leads to its workspace (12 §8 "No Connect chrome"), so
// Connect's drive view never shows; any other drive is not found here.
export const Route = createFileRoute("/_app/d/$driveSlug")({
  ...options,
  component: DriveRoute,
  notFoundComponent: NotFound,
});

function DriveRoute() {
  const { driveId } = Route.useLoaderData() as { driveId: string };
  const drives = useDrives();
  const account = useAccount();
  const files = useDriveFiles(driveId);
  if (!files || !drives) return null;
  if (filesOfType(files, WORKSPACE_TYPE).length !== 1) return <NotFound />;
  const workspace = loadedDrivePath(
    driveId,
    account.status === "ready" ? account.memberships : [],
    drives,
  );
  return <Navigate to="/$workspace" params={{ workspace } as never} replace />;
}
