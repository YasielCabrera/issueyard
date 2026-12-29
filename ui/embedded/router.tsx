import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  type AnyRoute,
  type RouterHistory,
} from "@tanstack/react-router";
import { useDriveSession } from "../lib/drive-context.js";
import { drivePath } from "../lib/organization-route.js";
import { ContentSkeleton } from "../shell/content-skeleton.js";
import { NotFound } from "../shell/not-found.js";
import { Shell } from "../shell/shell.js";
import { WorkspaceRouteBody } from "../shell/workspace-route.js";
import { pages } from "./pages.mjs";
import type { driveNavigation } from "./navigation.js";

const root = createRootRouteWithContext<{ driveId: string }>()({
  component: Outlet,
});
const app = createRoute({
  getParentRoute: () => root,
  id: "_app",
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});
const workspace = createRoute({
  getParentRoute: () => app,
  path: "$workspace",
  loader: ({ context, params }) => {
    if (params.workspace !== drivePath(context.driveId)) throw notFound();
    return { driveId: context.driveId };
  },
  notFoundComponent: NotFound,
  component: Workspace,
});

function Workspace() {
  const drive = useDriveSession();
  if (!drive) throw notFound();
  const { driveId } = drive.owner;
  return <WorkspaceRouteBody slug={drivePath(driveId)} data={{ driveId }} />;
}

// Same layout hierarchy as Connect's generated tree. Only the workspace
// subtree is included. The installed package never registers these routes
// on the host router or replaces the host's root, app or settings routes.
function children(parent: AnyRoute, prefix = ""): AnyRoute[] {
  return Object.entries(pages).flatMap(([key, route]) => {
    if (!key.startsWith(prefix)) return [];
    const path = key.slice(prefix.length);
    const ancestor = Object.keys(pages).find(
      (candidate) =>
        candidate.startsWith(prefix) && key.startsWith(candidate + "/"),
    );
    if (ancestor) return [];
    // Like the generated Connect tree, bind each file route before init.
    Object.assign(route.options, {
      getParentRoute: () => parent,
      path: "/" + path,
    });
    return [route.addChildren(children(route, key + "/"))];
  });
}
const routeTree = root.addChildren([
  app.addChildren([workspace.addChildren(children(workspace))]),
]);

export function driveRouter(
  driveId: string,
  history: RouterHistory,
  rewrite: ReturnType<typeof driveNavigation>["rewrite"],
) {
  return createRouter({
    history,
    rewrite,
    routeTree,
    context: { driveId },
    defaultNotFoundComponent: NotFound,
    defaultPendingComponent: ContentSkeleton,
    defaultPreload: false,
  });
}
