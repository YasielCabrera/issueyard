// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "../components/ui/sidebar.js";
import { WorkspaceProvider } from "../lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../lib/workspace-shell.js";
import { DashboardDocumentsProvider } from "../screens/dashboards/documents.js";
import { dashboardDocument } from "../../tests/harness/dashboards/harness.js";
import {
  ALICE,
  workspace,
  workspaceDataOf,
} from "../../tests/views/fixture.js";
import { reactor, resetReactor } from "../../tests/views/reactor-mock.js";
import { SidebarFavorites, type FavoritesScope } from "./sidebar-favorites.js";

vi.mock("@powerhousedao/reactor-browser", async (original) =>
  (await import("../../tests/views/reactor-mock.js")).mockReactorBrowser(
    original,
  ),
);

beforeEach(() => {
  resetReactor();
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          memberships: [],
          preferences: JSON.stringify({
            favorites: {
              "workspace-1": [
                { id: "d2", kind: "dashboard", position: 2 },
                { id: "gone", kind: "dashboard", position: 1.5 },
                { id: "d1", kind: "dashboard", position: 1 },
                { id: "p1", kind: "dashboard", position: 3 },
              ],
            },
          }),
        },
      },
    },
  ];
});
afterEach(cleanup);

function show(scope: FavoritesScope) {
  const root = createRootRoute();
  const page = () => (
    <WorkspaceProvider data={workspaceDataOf(workspace)}>
      <WorkspaceViewsProvider views={[]}>
        <DashboardDocumentsProvider
          documents={[
            dashboardDocument("d1", { name: "First" }),
            dashboardDocument("d2", { name: "Second" }),
            dashboardDocument("p1", {
              name: "Project one",
              scope: { kind: "PROJECT", projectId: "project-tl" },
            }),
          ]}
        >
          <SidebarProvider>
            <ul>
              <SidebarFavorites scope={scope} slug="acme" />
            </ul>
          </SidebarProvider>
        </DashboardDocumentsProvider>
      </WorkspaceViewsProvider>
    </WorkspaceProvider>
  );
  const any = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: page,
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: page,
  });
  return render(
    <RouterProvider
      router={createRouter({
        routeTree: root.addChildren([home, any]),
        history: createMemoryHistory({ initialEntries: ["/acme/all"] }),
      })}
    />,
  );
}

describe("sidebar favorites", () => {
  it("lists the workspace's favorite dashboards in position order and skips documents it can't read", async () => {
    show({ kind: "WORKSPACE" });
    await waitFor(() =>
      expect(
        screen.getAllByRole("link").map((link) => link.textContent),
      ).toEqual(["First", "Second"]),
    );
    expect(
      screen.getByRole("link", { name: "First" }).getAttribute("href"),
    ).toBe("/acme/dashboards/d1");
  });

  it("lists a project's favorites under that project only", async () => {
    show({ kind: "PROJECT", projectId: "project-tl", projectKey: "TL" });
    await waitFor(() =>
      expect(
        screen.getAllByRole("link").map((link) => link.textContent),
      ).toEqual(["Project one"]),
    );
    expect(
      screen.getByRole("link", { name: "Project one" }).getAttribute("href"),
    ).toBe("/acme/TL/dashboards/p1");
  });
});
