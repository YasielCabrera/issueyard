// @vitest-environment happy-dom
// The sidebar's Projects group (12 §4.1): visible, non-archived, non-hidden
// projects, starred first, then by name; a row's ⋯ menu offers Star, Hide
// and Project settings.
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../../ui/lib/workspace-shell.js";
import type { Role, WorkspaceData } from "../../ui/lib/workspace.js";
import { CreateProjectHost } from "../../ui/screens/project/create-project-host.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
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

function setup(
  options: { role?: Role; empty?: boolean; collapsed?: boolean } = {},
) {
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
    plans: [],
    me: ALICE,
    role: options.role ?? "owner",
    roleFor: () => options.role ?? "owner",
    folders: new Map(),
  };
  if (options.empty) data.projects = [];
  const page = () => (
    <IndexApiProvider api={new FakeIndexApi()}>
      <WorkspaceProvider data={data}>
        <CreateProjectHost>
          <WorkspaceViewsProvider views={[]}>
            <TooltipProvider>
              <SidebarProvider defaultOpen={!options.collapsed}>
                <WorkspaceNav />
              </SidebarProvider>
            </TooltipProvider>
          </WorkspaceViewsProvider>
        </CreateProjectHost>
      </WorkspaceProvider>
    </IndexApiProvider>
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
    expect(
      screen.getByRole("button", { name: t("project.create.open") }),
    ).toBeTruthy();
    expect(screen.queryByText(t("sidebar.noProjects"))).toBeNull();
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

  // AC 12-20
  it("offers an owner New project, and says there are none when the workspace has no project", async () => {
    const { router } = setup({ empty: true });
    expect(await screen.findByText(t("sidebar.noProjects"))).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("project.create.open") }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: t("project.create.title"),
    });
    await userEvent.type(
      within(dialog).getByLabelText(t("project.create.name")),
      "Tracker",
    );
    const key = within(dialog).getByLabelText(t("project.create.key"));
    await userEvent.clear(key);
    await userEvent.type(key, "TL");
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("project.create.submit") }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/TL"),
    );
  });

  // AC 12-20
  it("shows a member the empty line and no New project action", async () => {
    setup({ role: "member", empty: true });
    expect(await screen.findByText(t("sidebar.noProjects"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("project.create.open") }),
    ).toBeNull();
  });

  // AC 12-20
  it("hides the action and the empty line in the rail", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    setup({ empty: true, collapsed: true });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: t("project.create.open") }),
      ).toBeNull(),
    );
    expect(screen.queryByText(t("sidebar.noProjects"))).toBeNull();
  });
});
