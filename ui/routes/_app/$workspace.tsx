import { createFileRoute } from "@tanstack/react-router";
import { loadWorkspaceRoute } from "../../lib/workspace-attach.js";
import { NotFound } from "../../shell/not-found.js";
import { WorkspaceRouteBody } from "../../shell/workspace-route.js";

type WorkspaceSearch = {
  ticket?: string;
  newTicket?: string;
  project?: string;
  title?: string;
  description?: string;
};

// A workspace is a drive whose slug is the URL's. resolveDriveRoute waits
// while drives are still arriving, so a cold deep link doesn't show not found
// too early. An attach started from the switcher counts as arriving too
// (ui/lib/workspace-attach.ts): the layout keeps the loading skeleton until
// that drive is open, and shows an error with Retry when the attach fails.
// The shell reads the drive's documents (ui/lib/workspace-shell.tsx) so the
// sidebar and palette share them. `?ticket=` opens the side panel over any
// workspace screen (06 "Ticket open mode"), and `?newTicket=1` the new-ticket
// dialog (05 "Prefill").
export const Route = createFileRoute("/_app/$workspace")({
  validateSearch: (search: Record<string, unknown>): WorkspaceSearch => ({
    ticket: typeof search.ticket === "string" ? search.ticket : undefined,
    newTicket:
      search.newTicket === "1" || search.newTicket === 1 ? "1" : undefined,
  }),
  loader: ({ context, params, abortController }) =>
    loadWorkspaceRoute({
      slug: params.workspace,
      store: context.store,
      arrivals: context.arrivals,
      signal: abortController.signal,
    }),
  notFoundComponent: NotFound,
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const data = Route.useLoaderData();
  const { workspace: slug } = Route.useParams();
  return <WorkspaceRouteBody slug={slug} data={data} />;
}
