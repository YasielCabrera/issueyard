// @vitest-environment happy-dom
// The sidebar's Projects group (12 §4.1): visible, non-archived, non-hidden
// projects, starred first, then by name; a row's ⋯ menu offers Star, Hide
// and Project settings.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { SidebarProvider } from "../../ui/components/ui/sidebar.js";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { resetAccountSession } from "../../ui/lib/account.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../../ui/lib/workspace-shell.js";
import type { WorkspaceData } from "../../ui/lib/workspace.js";
import {
  ALICE,
  project,
  workspace,
} from "../../ui/screens/testing/documents.js";
import { WorkspaceNav } from "../../ui/shell/sidebar-workspace.js";
import { t } from "../../ui/strings/index.js";
import { reactor, resetReactor } from "../views/reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../views/reactor-mock.js")).mockReactorBrowser(orig),
);

afterEach(() => {
  cleanup();
  resetReactor();
  resetAccountSession();
});

function setup() {
  const ws = workspace({ name: "Acme", slug: "acme" });
  const id = ws.header.id;
  const api = project({ key: "API", name: "Gateway" });
  const tl = project({ key: "TL", name: "Ticket landia" });
  const web = project({ key: "WEB", name: "Website" });
  const ops = project({ key: "OPS", name: "Operations" });
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          preferences: JSON.stringify({
            starredProjects: { [id]: [{ id: web.header.id, position: 0 }] },
            hiddenProjects: { [id]: [{ id: ops.header.id }] },
          }),
          memberships: [],
        },
      },
    },
  ];
  const data: WorkspaceData = {
    driveId: "drive-1",
    slug: "acme",
    workspace: ws,
    projects: [api, tl, web, ops],
    tickets: [],
    me: ALICE,
    role: "owner",
    roleFor: () => "owner",
    folders: new Map(),
  };
  const page = () => (
    <WorkspaceProvider data={data}>
      <WorkspaceViewsProvider views={[]}>
        <TooltipProvider>
          <SidebarProvider>
            <WorkspaceNav />
          </SidebarProvider>
        </TooltipProvider>
      </WorkspaceViewsProvider>
    </WorkspaceProvider>
  );
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "$", component: page }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/acme/my"] }),
  });
  render(<RouterProvider router={router} />);
  return { router, id, tl };
}

const projectRows = () =>
  [
    ...screen
      .getByRole("list", { name: t("sidebar.projects") })
      .querySelectorAll("a"),
  ].map((a) => a.textContent);

describe("the sidebar's projects", () => {
  it("leave out hidden projects and list starred ones first, then by name", async () => {
    setup();
    await waitFor(() =>
      expect(projectRows()).toEqual([
        "WEBWebsite",
        "APIGateway",
        "TLTicket landia",
      ]),
    );
  });

  it("star, hide and open settings from a row's menu", async () => {
    const { router, id, tl } = setup();
    await waitFor(() => expect(projectRows()).toHaveLength(3));
    const menu = () =>
      screen.getByRole("button", {
        name: t("sidebar.projectMenu", { name: "Ticket landia" }),
      });
    await userEvent.click(menu());
    await userEvent.click(
      await screen.findByRole("menuitem", { name: t("sidebar.starProject") }),
    );
    await userEvent.click(menu());
    await userEvent.click(
      await screen.findByRole("menuitem", { name: t("sidebar.hideProject") }),
    );
    await act(() => Promise.resolve());
    expect(
      reactor.writes.flatMap((w) => w.actions.map((a) => a.input)),
    ).toEqual([
      expect.objectContaining({
        key: "starredProjects",
        scope: id,
        itemId: tl.header.id,
      }),
      expect.objectContaining({
        key: "hiddenProjects",
        scope: id,
        itemId: tl.header.id,
      }),
    ]);
    await userEvent.click(menu());
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: t("sidebar.projectSettings"),
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/TL/settings/general"),
    );
  });
});
