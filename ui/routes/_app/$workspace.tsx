import { resolveDriveRoute } from "@powerhousedao/reactor-browser";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { Suspense } from "react";
import { WorkspaceScope } from "../../lib/workspace-context.js";
import { WorkspaceHome } from "../../screens/project/workspace-home.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";
import { LayoutOutlet } from "../../shell/layout-outlet.js";
import { NotFound } from "../../shell/not-found.js";

type WorkspaceSearch = { ticket?: string; newTicket?: string };

// A workspace is a drive whose slug is the URL's. resolveDriveRoute waits
// while drives are still arriving, so a cold deep link doesn't show not found
// too early. `?ticket=` opens the side panel over any workspace screen (06
// "Ticket open mode"), and `?newTicket=1` the new-ticket dialog (05 "Prefill").
export const Route = createFileRoute("/_app/$workspace")({
  validateSearch: (search: Record<string, unknown>): WorkspaceSearch => ({
    ticket: typeof search.ticket === "string" ? search.ticket : undefined,
    newTicket:
      search.newTicket === "1" || search.newTicket === 1 ? "1" : undefined,
  }),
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
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { driveId } = Route.useLoaderData();
  return (
    <Suspense fallback={<ContentSkeleton />}>
      <WorkspaceScope driveId={driveId}>
        <LayoutOutlet index={<WorkspaceHome />} />
      </WorkspaceScope>
    </Suspense>
  );
}
