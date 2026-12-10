// @vitest-environment happy-dom
// The sidebar's Projects group (12 §4.1): visible, non-archived, non-hidden
// projects in the account's saved order (`projectOrder`), the rest after them
// starred first, then by name; a drag of a row saves a new order; a row's ⋯
// menu offers Star, Hide and Project settings.
import {
  act,
  cleanup,
  fireEvent,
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
  vi.restoreAllMocks();
  cleanup();
  resetReactor();
  resetAccountSession();
});

function setup(
  options: {
    role?: Role;
    empty?: boolean;
    collapsed?: boolean;
    /** Keys of the saved `projectOrder`. */
    order?: string[];
  } = {},
) {
  const ws = workspace({ name: "Acme", slug: "acme" });
  const id = ws.header.id;
  const api = project({ key: "API", name: "Gateway" });
  const iy = project({ key: "IY", name: "Issueyard" });
  const web = project({ key: "WEB", name: "Website" });
  const ops = project({ key: "OPS", name: "Operations" });
  const byKey = { API: api, IY: iy, WEB: web, OPS: ops } as Record<
    string,
    typeof api
  >;
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          preferences: JSON.stringify({
            starredProjects: { [id]: [{ id: web.header.id, position: 0 }] },
            hiddenProjects: { [id]: [{ id: ops.header.id }] },
            ...(options.order && {
              projectOrder: {
                [id]: options.order.map((key) => byKey[key].header.id),
              },
            }),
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
    projects: [api, iy, web, ops],
    issues: [],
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
  return { router, id, iy, byKey };
}

const projectRows = () =>
  [
    ...screen
      .getByRole("list", { name: t("sidebar.projects") })
      .querySelectorAll("a"),
  ].map((a) => a.textContent);

const rowHeight = 36;
const link = (name: string) =>
  screen
    .getByRole("list", { name: t("sidebar.projects") })
    .querySelector(`a[href$="/${name}"]`) as HTMLElement;

/**
 * Drags the row of `from` onto the row of `to` with the pointer. happy-dom
 * lays nothing out, so each project row gets a 32 px box, 36 px apart.
 */
function dragRow(from: string, to: string) {
  const list = screen.getByRole("list", { name: t("sidebar.projects") });
  const items = [...list.children];
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const index = items.indexOf(this.closest("li[data-sidebar=menu-item]")!);
      return DOMRect.fromRect(
        index === -1
          ? {}
          : { x: 0, y: index * rowHeight, width: 240, height: 32 },
      );
    },
  );
  const centre = (key: string) =>
    items.indexOf(link(key).closest("li")!) * rowHeight + 16;
  const pointer = (type: string, y: number) =>
    act(() => {
      document.dispatchEvent(
        new PointerEvent(type, { clientX: 20, clientY: y, isPrimary: true }),
      );
    });
  fireEvent.pointerDown(link(from), {
    button: 0,
    isPrimary: true,
    clientX: 20,
    clientY: centre(from),
  });
  pointer("pointermove", centre(from) + 10);
  pointer("pointermove", centre(to));
  pointer("pointerup", centre(to));
}

const orderWrites = () =>
  reactor.writes
    .flatMap((w) => w.actions.map((a) => a.input as { key: string }))
    .filter((input) => input.key === "projectOrder");

describe("the sidebar's projects", () => {
  it("leave out hidden projects and list starred ones first, then by name", async () => {
    setup();
    await waitFor(() =>
      expect(projectRows()).toEqual([
        "WEBWebsite",
        "APIGateway",
        "IYIssueyard",
      ]),
    );
    expect(
      screen.getByRole("button", { name: t("project.create.open") }),
    ).toBeTruthy();
    expect(screen.queryByText(t("sidebar.noProjects"))).toBeNull();
  });

  // AC 12-23
  it("follow the saved order, then starred, then by name, and leave out hidden ones", async () => {
    setup({ order: ["OPS", "API"] });
    await waitFor(() =>
      expect(projectRows()).toEqual([
        "APIGateway",
        "WEBWebsite",
        "IYIssueyard",
      ]),
    );
  });

  // AC 12-23
  it("save the order a drag makes and show it at once, without opening the project", async () => {
    const { router, id, byKey } = setup();
    await waitFor(() => expect(projectRows()).toHaveLength(3));
    dragRow("IY", "WEB");
    expect(projectRows()).toEqual(["IYIssueyard", "WEBWebsite", "APIGateway"]);
    await act(() => Promise.resolve());
    expect(orderWrites()).toEqual([
      expect.objectContaining({
        key: "projectOrder",
        scope: id,
        value: JSON.stringify(
          ["IY", "WEB", "API"].map((key) => byKey[key].header.id),
        ),
      }),
    ]);
    fireEvent.click(link("IY"));
    expect(router.state.location.pathname).toBe("/acme/my");
  });

  // AC 12-23
  it("don't drag in the rail", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    setup({ collapsed: true });
    await waitFor(() => expect(projectRows()).toHaveLength(3));
    dragRow("IY", "WEB");
    await act(() => Promise.resolve());
    expect(orderWrites()).toEqual([]);
    expect(projectRows()).toEqual(["WEBWebsite", "APIGateway", "IYIssueyard"]);
  });

  it("star, hide and open settings from a row's menu", async () => {
    const { router, id, iy } = setup();
    await waitFor(() => expect(projectRows()).toHaveLength(3));
    const menu = () =>
      screen.getByRole("button", {
        name: t("sidebar.projectMenu", { name: "Issueyard" }),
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
        itemId: iy.header.id,
      }),
      expect.objectContaining({
        key: "hiddenProjects",
        scope: id,
        itemId: iy.header.id,
      }),
    ]);
    await userEvent.click(menu());
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: t("sidebar.projectSettings"),
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/IY/settings/general"),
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
    await userEvent.type(key, "IY");
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("project.create.submit") }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/IY"),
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
