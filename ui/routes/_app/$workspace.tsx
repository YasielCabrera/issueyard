import { resolveDriveRoute } from "@powerhousedao/reactor-browser";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { WorkspaceHome } from "../../screens/views/screens.js";
import { LayoutOutlet } from "../../shell/layout-outlet.js";
import { NotFound } from "../../shell/not-found.js";

// A workspace is a drive whose slug is the URL's. resolveDriveRoute waits
// while drives are still arriving, so a cold deep link doesn't show not found
// too early. The shell reads the workspace's documents (ui/lib/workspace.tsx).
export const Route = createFileRoute("/_app/$workspace")({
  loader: async ({ context, params, abortController }) => {
    const result = await resolveDriveRoute({
      store: context.store,
      arrivals: context.arrivals,
      driveSlug: params.workspace,
      signal: abortController.signal,
    });
    if (result.kind === "drive-not-found") throw notFound();
    return { driveId: result.driveId };
  },
  notFoundComponent: NotFound,
  component: () => <LayoutOutlet index={<WorkspaceHome />} />,
});
