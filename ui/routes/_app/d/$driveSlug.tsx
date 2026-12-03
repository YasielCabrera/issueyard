import { options } from "@powerhousedao/connect/routes/_app/d/$driveSlug";
import { createFileRoute, Navigate } from "@tanstack/react-router";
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
  const { driveSlug } = Route.useParams();
  const files = useDriveFiles(driveId);
  if (!files) return null;
  if (filesOfType(files, WORKSPACE_TYPE).length === 0) return <NotFound />;
  return (
    <Navigate
      to="/$workspace"
      params={{ workspace: driveSlug } as never}
      replace
    />
  );
}
