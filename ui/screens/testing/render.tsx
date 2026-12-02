// Renders a component inside a memory router, as the routes would.
import { render } from "@testing-library/react";
import {
  type AnyRouter,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { TooltipProvider } from "../../components/ui/tooltip.js";

export function renderInRouter(
  ui: ReactNode,
  path = "/",
): { router: AnyRouter; container: HTMLElement; unmount: () => void } {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: () => ui,
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => ui,
  });
  const router = createRouter({
    routeTree: root.addChildren([index, page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const { container, unmount } = render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  );
  return { router, container, unmount };
}
