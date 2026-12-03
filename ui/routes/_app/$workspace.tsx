import { resolveDriveRoute } from "@powerhousedao/reactor-browser";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { WorkspaceGate } from "../../lib/workspace-shell.js";
import { WorkspaceHome } from "../../screens/views/screens.js";
import { NewTicketHost } from "../../screens/ticket/new-ticket-host.js";
import { TicketPanelHost } from "../../screens/ticket/ticket-panel.js";
import { LayoutOutlet } from "../../shell/layout-outlet.js";
import { NotFound } from "../../shell/not-found.js";
import { ScreenPlaceholder } from "../../shell/screen-placeholder.js";

type WorkspaceSearch = {
  ticket?: string;
  newTicket?: string;
  project?: string;
  title?: string;
  description?: string;
};

// A workspace is a drive whose slug is the URL's. resolveDriveRoute waits
// while drives are still arriving, so a cold deep link doesn't show not found
// too early. The shell reads the drive's documents (ui/lib/workspace-shell.tsx)
// so the sidebar and palette share them. `?ticket=` opens the side panel over
// any workspace screen (06 "Ticket open mode"), and `?newTicket=1` the
// new-ticket dialog (05 "Prefill").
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
  return (
    <WorkspaceGate
      fallback={
        <LayoutOutlet index={<ScreenPlaceholder screen="screen.workspace" />} />
      }
    >
      <NewTicketHost>
        <LayoutOutlet index={<WorkspaceHome />} />
        <TicketPanelHost />
      </NewTicketHost>
    </WorkspaceGate>
  );
}
