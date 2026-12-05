// Renders the Dashboards page as the routes do, over in-memory dashboard
// documents: a writer applies the real reducers, so a save changes the
// documents the page then lists. Test files must mock
// "@powerhousedao/reactor-browser" with mockReactorBrowser first.
import { render } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type AnyRouter,
} from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { DashboardV1 } from "../../../document-models/index.js";
import { TooltipProvider } from "../../../ui/components/ui/tooltip.js";
import { Toaster } from "../../../ui/components/ui/sonner.js";
import { SidebarProvider } from "../../../ui/components/ui/sidebar.js";
import { IndexApiProvider } from "../../../ui/lib/use-index-api.js";
import { WorkspaceProvider } from "../../../ui/lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../../../ui/lib/workspace-shell.js";
import { FakeIndexApi } from "../../../ui/screens/testing/fake-index-api.js";
import { workspace, workspaceDataOf } from "../../views/fixture.js";
import type { ViewsWorkspace } from "../../../ui/screens/views/model/workspace.js";
import { DashboardsApiProvider } from "../../../ui/screens/dashboards/api.js";
import {
  DashboardDocumentsProvider,
  DashboardWriterProvider,
  type DashboardWriter,
} from "../../../ui/screens/dashboards/documents.js";
import {
  DashboardsIndex,
  DashboardsPage,
} from "../../../ui/screens/dashboards/page.js";
import { FakeDashboardsApi } from "../../../ui/screens/dashboards/testing/fake-dashboards-api.js";

type Dashboard = ReturnType<typeof DashboardV1.utils.createDocument>;

const AT = "2026-12-01T10:00:00.000Z";

/** A dashboard document in `scope` with `widgets`, as the drive holds it. */
export function dashboardDocument(
  id: string,
  options: {
    name?: string;
    scope?: { kind: "WORKSPACE" } | { kind: "PROJECT"; projectId: string };
    position?: number;
    widgets?: unknown[];
  } = {},
): Dashboard {
  const document = DashboardV1.reducer(
    DashboardV1.utils.createDocument(),
    DashboardV1.actions.initDashboard({
      name: options.name ?? "Team",
      scope: options.scope ?? { kind: "WORKSPACE" },
      position: options.position ?? 1,
      widgets: (options.widgets ?? []) as never,
      at: AT,
    }),
  );
  document.header.id = id;
  return document;
}

export type DashboardHarness = {
  router: AnyRouter;
  api: FakeDashboardsApi;
  index: FakeIndexApi;
  /** Every action the page sent, with the document it went to. */
  written: { documentId: string; type: string; input: unknown }[];
  documents: () => Dashboard[];
  /** Applies an action as another member, as a change that synced in. */
  remote: (documentId: string, action: unknown) => void;
};

export function renderDashboards(options: {
  documents?: Dashboard[];
  data?: ViewsWorkspace;
  projectKey?: string;
  dashboardId?: string;
  /** Sets the fake API up before anything loads. */
  prepare?: (api: FakeDashboardsApi) => void;
}): ReturnType<typeof render> & DashboardHarness {
  const api = new FakeDashboardsApi();
  options.prepare?.(api);
  const index = new FakeIndexApi();
  const written: DashboardHarness["written"] = [];
  let current = options.documents ?? [];
  const listeners = new Set<() => void>();
  const publish = (docs: Dashboard[]) => {
    current = docs;
    for (const listener of listeners) listener();
  };
  const apply = (id: string, actions: unknown[]) => {
    current = current.map((document) => {
      if (document.header.id !== id) return document;
      let next = document;
      for (const action of actions as { type: string; input: unknown }[]) {
        written.push({
          documentId: id,
          type: action.type,
          input: action.input,
        });
        const before = (next.operations as unknown as { global: unknown[] })
          .global.length;
        next = DashboardV1.reducer(next, action as never);
        const operations = (
          next.operations as unknown as { global: { error?: string }[] }
        ).global;
        const last = operations.at(-1);
        if (operations.length > before && last?.error)
          throw new Error(last.error);
      }
      return next;
    });
    publish(current);
  };
  let created = 0;
  const writer: DashboardWriter = {
    create: async (input) => {
      created += 1;
      const id = `created-${created}`;
      const document = dashboardDocument(id, {
        name: input.name,
        scope: input.scope,
        position: input.position,
        widgets: input.widgets,
      });
      written.push({
        documentId: id,
        type: "INIT_DASHBOARD",
        input: { name: input.name, widgets: input.widgets },
      });
      current = [...current, document];
      publish(current);
      return Promise.resolve(id);
    },
    execute: (documentId, actions) =>
      new Promise<void>((resolve) => {
        apply(documentId, actions);
        resolve();
      }),
  };
  const data = workspaceDataOf(options.data ?? workspace);
  const projectKey = options.projectKey;

  function Page() {
    const documents = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => current,
    );
    return (
      <WorkspaceProvider data={data}>
        <WorkspaceViewsProvider views={[]}>
          <IndexApiProvider api={index}>
            <DashboardsApiProvider api={api}>
              <DashboardDocumentsProvider documents={documents}>
                <DashboardWriterProvider writer={writer}>
                  <TooltipProvider>
                    <SidebarProvider>
                      {options.dashboardId === undefined ? (
                        <DashboardsIndex projectKey={projectKey} />
                      ) : (
                        <DashboardsPage
                          projectKey={projectKey}
                          dashboardId={options.dashboardId}
                        />
                      )}
                    </SidebarProvider>
                  </TooltipProvider>
                  <Toaster />
                </DashboardWriterProvider>
              </DashboardDocumentsProvider>
            </DashboardsApiProvider>
          </IndexApiProvider>
        </WorkspaceViewsProvider>
      </WorkspaceProvider>
    );
  }

  const root = createRootRoute();
  const any = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: Page,
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: Page,
  });
  const start = projectKey
    ? `/acme/${projectKey}/dashboards/${options.dashboardId ?? ""}`
    : `/acme/dashboards/${options.dashboardId ?? ""}`;
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: [start] }),
  });
  const rendered = render(<RouterProvider router={router} />);
  const harness: DashboardHarness = {
    router,
    api,
    index,
    written,
    documents: () => current,
    remote: (documentId, action) => apply(documentId, [action]),
  };
  return { ...rendered, ...harness };
}
