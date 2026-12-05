// Renders a ticket view as the routes do: a memory router, the workspace
// documents, the fake index and the fake reactor of reactor-mock.ts. Test files must
// mock "@powerhousedao/reactor-browser" with mockReactorBrowser first.
import { render, type RenderResult } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  type AnyRouter,
} from "@tanstack/react-router";
import type { PHDocument } from "document-model";
import type { ReactNode } from "react";
import { SidebarProvider } from "../../ui/components/ui/sidebar.js";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import type { WorkspaceData } from "../../ui/lib/workspace.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../../ui/lib/workspace-shell.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import type { Scope } from "../../ui/screens/views/model/groups.js";
import type { ViewsWorkspace } from "../../ui/screens/views/model/workspace.js";
import {
  ViewScreen,
  type FixedView,
} from "../../ui/screens/views/view-screen.js";
import type { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { TL, workspace, workspaceDataOf } from "./fixture.js";

export type Rendered = RenderResult & { router: AnyRouter };

const ALL: FixedView[] = [
  {
    id: "all",
    label: "All",
    base: fixedBase("board"),
    fixedFilters: [],
  },
];

/** Stubs the layout APIs happy-dom lacks, so virtualized lists render rows. */
export function stubLayout(height = 800) {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
  for (const [name, value] of [
    ["offsetHeight", height],
    ["offsetWidth", 1200],
    ["clientHeight", height],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => value,
    });
  HTMLElement.prototype.getBoundingClientRect = function () {
    return DOMRect.fromRect({ x: 0, y: 0, width: 1200, height });
  };
}

export function renderView(options: {
  index: FakeIndexApi;
  data?: ViewsWorkspace;
  /** The project folder ids the shell knows, by project id. */
  folders?: WorkspaceData["folders"];
  scope?: Scope;
  fixed?: FixedView[];
  views?: PHDocument[];
  savedViewId?: string | null;
  path?: string;
  /** Another view screen in place of the plain one, such as a page's locked tab. */
  screen?: ReactNode;
  /** Extra UI beside the view, such as the shell's command layer. */
  around?: (view: ReactNode) => ReactNode;
}): Rendered {
  const data = {
    ...workspaceDataOf(options.data ?? workspace),
    ...(options.folders && { folders: options.folders }),
  };
  const scope = options.scope ?? { kind: "project", projectId: TL.id };
  const tabScope =
    scope.kind === "project"
      ? { kind: "project" as const, projectId: scope.projectId }
      : { kind: "workspace" as const };
  const view = options.screen ?? (
    <ViewScreen
      scope={scope}
      tabScope={tabScope}
      fixed={options.fixed ?? ALL}
      activeFixed={(options.fixed ?? ALL)[0].id}
      onSelectFixed={() => undefined}
      savedViewId={options.savedViewId ?? null}
      onOpenView={() => undefined}
    />
  );
  const page = () => (
    <WorkspaceProvider data={data}>
      <WorkspaceViewsProvider views={options.views ?? []}>
        <IndexApiProvider api={options.index}>
          <TooltipProvider>
            <SidebarProvider>
              <div style={{ height: 800 }}>
                {options.around ? options.around(view) : view}
              </div>
            </SidebarProvider>
          </TooltipProvider>
        </IndexApiProvider>
        <Toaster />
      </WorkspaceViewsProvider>
    </WorkspaceProvider>
  );
  const root = createRootRoute();
  const project = createRoute({
    getParentRoute: () => root,
    path: "$workspace/$projectKey",
    component: page,
  });
  const any = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: page,
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: page,
  });
  const router = createRouter({
    routeTree: root.addChildren([index, project, any]),
    history: createMemoryHistory({
      initialEntries: [options.path ?? "/acme/TL"],
    }),
  });
  const result = render(<RouterProvider router={router} />);
  return { ...result, router };
}
