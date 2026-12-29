// @vitest-environment happy-dom
// The workspace switcher (12 §4.1): the account's workspaces with the role
// their rosters give the user, and the highlighted workspace's projects in
// Starred, Recently opened, All and Hidden from the account's preferences.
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
import { CreateProjectHost } from "../../ui/screens/project/create-project-host.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import type {
  ProjectDocument,
  Role,
  WorkspaceData,
} from "../../ui/lib/workspace.js";
import {
  ALICE,
  project,
  workspace,
} from "../../ui/screens/testing/documents.js";
import { WorkspaceSwitcher } from "../../ui/shell/workspace-switcher.js";
import { t } from "../../ui/strings/index.js";
import { reactor, resetReactor } from "../views/reactor-mock.js";

// A second workspace this Connect attached: its drive lists the workspace
// document and its rosters, and its rosters hold Alice as a member.
const other = { driveId: "drive-2", workspaceId: "ws-2" };
const otherDocs = new Map<string, unknown>();

vi.mock("@powerhousedao/reactor-browser", async (orig) => {
  const base = await (
    await import("../views/reactor-mock.js")
  ).mockReactorBrowser(orig);
  const mock = await import("../views/reactor-mock.js");
  const lists = new Map<string, unknown[]>();
  const full = Object.assign(Object.create(mock.reactor) as object, {
    getIncomingRelationshipEdges: () =>
      Promise.resolve({
        results: [{ sourceId: other.driveId, relationshipType: "drive/child" }],
      }),
    getOutgoingRelationshipEdges: (driveId: string) =>
      Promise.resolve({
        results:
          driveId === "drive-2"
            ? [...otherDocs.entries()].map(([id, doc]) => ({
                targetId: id,
                relationshipType: "drive/child",
                metadata: {
                  documentType: (doc as { header: { documentType: string } })
                    .header.documentType,
                },
              }))
            : [],
      }),
  });
  const getDocuments = (ids: string[]) =>
    Promise.resolve(ids.map((id) => otherDocs.get(id)));
  const cache = {
    getBatch: getDocuments,
    get: (id: string) => getDocuments([id]).then(([doc]) => doc),
  };
  const drives = [{ header: { id: "drive-1" } }, { header: { id: "drive-2" } }];
  return {
    ...base,
    getFullReactorClient: () => full,
    useDrives: () => drives,
    useDocumentCache: () => cache,
    useRenownAuth: () => ({ address: mock.reactor.user }),
    useDocumentById: (id: string | undefined) => [
      id ? otherDocs.get(id) : undefined,
    ],
    useDocumentsByIds: (ids: string[] | null) => {
      const key = (ids ?? []).join();
      if (!lists.has(key))
        lists.set(
          key,
          (ids ?? []).map((id) => otherDocs.get(id)).filter(Boolean),
        );
      return lists.get(key);
    },
  };
});

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  resetReactor();
  resetAccountSession();
  otherDocs.clear();
});

const AT = "2026-12-01T10:00:00.000Z";

function projects() {
  const api = project({ key: "API", name: "Gateway" });
  const iy = project({ key: "IY", name: "Issueyard" });
  const web = project({ key: "WEB", name: "Website" });
  const ops = project({ key: "OPS", name: "Operations" });
  // A restricted project, as INIT_PROJECT with `restricted` makes it.
  const secret = project({ key: "SEC", name: "Secret" });
  secret.state.global.restricted = true;
  secret.state.global.rosterId = "roster-sec";
  return { api, iy, web, ops, secret };
}

function setup(options: { role?: Role } = {}) {
  const ws = workspace({ name: "Acme", slug: "acme" });
  const p = projects();
  const all: ProjectDocument[] = [p.api, p.iy, p.web, p.ops, p.secret];
  const id = ws.header.id;
  // The second workspace, attached, where the rosters make Alice a member.
  const second = workspace({ name: "Beta", slug: "beta" });
  second.header.id = other.workspaceId;
  (second.header as { documentType: string }).documentType =
    "issueyard/workspace";
  otherDocs.set(second.header.id, second);
  for (const [name, members] of [
    ["roster-owners", []],
    ["roster-admins", []],
    ["roster-members", [ALICE]],
    ["roster-guests", []],
  ] as const)
    otherDocs.set(name, {
      header: { id: name, documentType: "powerhouse/reactor-group" },
      state: { global: { members } },
    });
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          preferences: JSON.stringify({
            starredProjects: { [id]: [{ id: p.web.header.id, position: 0 }] },
            hiddenProjects: { [id]: [{ id: p.ops.header.id }] },
            recentProjects: {
              [id]: [
                { id: p.iy.header.id, at: "2026-12-01T09:00:00.000Z" },
                { id: p.api.header.id, at: "2026-12-01T08:00:00.000Z" },
              ],
            },
          }),
          memberships: [
            membership("acme", "Acme", "drive-1", id),
            membership("beta", "Beta", "drive-2", other.workspaceId),
            membership("gamma", "Gamma", "drive-3", "ws-3"),
            { ...membership("left", "Left", "drive-4", "ws-4"), leftAt: AT },
          ],
        },
      },
    },
  ];
  const role = options.role ?? "owner";
  const data: WorkspaceData = {
    driveId: "drive-1",
    slug: "acme",
    workspace: ws,
    projects: all,
    issues: [],
    plans: [],
    me: ALICE,
    role,
    roleFor: () => role,
    folders: new Map(),
  };
  const page = () => (
    <IndexApiProvider api={new FakeIndexApi()}>
      <WorkspaceProvider data={data}>
        <CreateProjectHost>
          <TooltipProvider>
            <SidebarProvider>
              <WorkspaceSwitcher />
            </SidebarProvider>
          </TooltipProvider>
        </CreateProjectHost>
      </WorkspaceProvider>
    </IndexApiProvider>
  );
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "$", component: page }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/acme/settings"] }),
  });
  render(<RouterProvider router={router} />);
  return { router, p, workspaceId: id };
}

function membership(
  slug: string,
  name: string,
  driveId: string,
  workspaceId: string,
) {
  return {
    id: `m-${slug}`,
    workspaceId,
    driveId,
    ownerUrl: "http://localhost:4001",
    slug,
    name,
    joinedAt: AT,
    leftAt: null,
  };
}

async function openSwitcher() {
  await userEvent.click(
    await screen.findByRole("button", { name: t("switcher.open") }),
  );
  return screen.findByRole("dialog");
}

const group = (popover: HTMLElement, key: Parameters<typeof t>[0]) =>
  within(popover).queryByRole("region", { name: t(key) });

const keysIn = (region: HTMLElement | null) =>
  region
    ? [...region.querySelectorAll("[data-project-row]")].map((row) =>
        row.getAttribute("data-project-row"),
      )
    : [];

describe("the workspace switcher", () => {
  // AC 12-16
  it("lists the account's workspaces with the role their rosters give, and no last-active time", async () => {
    setup();
    const popover = await openSwitcher();
    const rows = () =>
      Object.fromEntries(
        [...popover.querySelectorAll("[data-workspace-row]")].map((row) => [
          row.getAttribute("data-workspace-row") ?? "",
          row.textContent,
        ]),
      );
    // The open workspace: its rosters make Alice the owner. Beta is attached
    // and its rosters make her a member; Gamma isn't attached, so no role.
    await waitFor(() =>
      expect(rows()).toEqual({
        acme: `AAcme${t("role.owner")}`,
        beta: `BBeta${t("role.member")}`,
        gamma: "GGamma",
      }),
    );
    expect(popover.querySelectorAll("time")).toHaveLength(0);
    expect(popover.textContent).not.toMatch(/ago|yesterday|active/i);
    expect(
      within(popover).getByRole("button", { name: t("switcher.create") }),
    ).toBeTruthy();
  });

  it("opens the open workspace's settings", async () => {
    const { router } = setup();
    const popover = await openSwitcher();
    await userEvent.click(
      within(popover).getByRole("button", {
        name: t("switcher.settings", { name: "Acme" }),
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/settings/general"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("groups the projects as Starred, Recently opened, All and Hidden", async () => {
    setup();
    const popover = await openSwitcher();
    await waitFor(() =>
      expect(keysIn(group(popover, "switcher.group.all"))).toEqual([
        "API",
        "IY",
        "SEC",
        "WEB",
      ]),
    );
    expect(keysIn(group(popover, "switcher.group.starred"))).toEqual(["WEB"]);
    expect(keysIn(group(popover, "switcher.group.recent"))).toEqual([
      "IY",
      "API",
    ]);
    expect(keysIn(group(popover, "switcher.group.hidden"))).toEqual(["OPS"]);

    // Sorted by name, then filtered by the search field.
    await userEvent.click(
      within(popover).getByRole("button", { name: t("switcher.sort") }),
    );
    await userEvent.click(
      await screen.findByRole("menuitemradio", {
        name: t("switcher.sort.name"),
      }),
    );
    expect(keysIn(group(popover, "switcher.group.all"))).toEqual([
      "API",
      "IY",
      "SEC",
      "WEB",
    ]);
    await userEvent.type(
      within(popover).getByLabelText(t("switcher.search")),
      "web",
    );
    expect(keysIn(group(popover, "switcher.group.all"))).toEqual(["WEB"]);
    expect(group(popover, "switcher.group.recent")).toBeNull();
  });

  it("shows a member only the restricted projects whose roster holds them", async () => {
    setup({ role: "member" });
    const popover = await openSwitcher();
    await waitFor(() =>
      expect(keysIn(group(popover, "switcher.group.all"))).toEqual([
        "API",
        "IY",
        "WEB",
      ]),
    );
    // Three visible projects: Starred and Recently opened would repeat All.
    expect(group(popover, "switcher.group.starred")).toBeNull();
    expect(group(popover, "switcher.group.recent")).toBeNull();
    expect(keysIn(group(popover, "switcher.group.hidden"))).toEqual(["OPS"]);
  });

  // AC 12-16
  it("opens a project and records it first under Recently opened", async () => {
    const { router, p, workspaceId } = setup();
    let popover = await openSwitcher();
    await waitFor(() =>
      expect(group(popover, "switcher.group.all")).not.toBeNull(),
    );
    // Website is starred, so it shows twice; the All group's row opens it.
    await userEvent.click(
      group(popover, "switcher.group.all")!.querySelector<HTMLElement>(
        "[data-project-row=WEB]",
      )!,
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/WEB"),
    );
    // The account document gets the entry for the next load to read.
    await waitFor(() =>
      expect(
        reactor.writes.flatMap((w) => w.actions.map((a) => a.input)),
      ).toContainEqual(
        expect.objectContaining({
          key: "recentProjects",
          scope: workspaceId,
          itemId: p.web.header.id,
        }),
      ),
    );
    popover = await openSwitcher();
    expect(keysIn(group(popover, "switcher.group.recent"))).toEqual([
      "WEB",
      "IY",
      "API",
    ]);
  });

  it("stars and hides a project from its row", async () => {
    const { p, workspaceId } = setup();
    const popover = await openSwitcher();
    await waitFor(() =>
      expect(group(popover, "switcher.group.all")).not.toBeNull(),
    );
    const all = within(group(popover, "switcher.group.all")!);
    await userEvent.click(
      all.getByRole("button", {
        name: t("switcher.star", { name: "Gateway" }),
      }),
    );
    await userEvent.click(
      all.getByRole("button", {
        name: t("switcher.hide", { name: "Issueyard" }),
      }),
    );
    await act(() => Promise.resolve());
    expect(
      reactor.writes.flatMap((w) => w.actions.map((a) => a.input)),
    ).toEqual([
      expect.objectContaining({
        key: "starredProjects",
        scope: workspaceId,
        itemId: p.api.header.id,
        value: JSON.stringify({ id: p.api.header.id, position: 1 }),
      }),
      expect.objectContaining({
        key: "hiddenProjects",
        scope: workspaceId,
        itemId: p.iy.header.id,
        value: JSON.stringify({ id: p.iy.header.id }),
      }),
    ]);
  });

  // AC 12-20
  it("offers an admin New project, and opens the project it creates", async () => {
    const { router } = setup({ role: "admin" });
    const popover = await openSwitcher();
    await userEvent.click(
      within(popover).getByRole("button", { name: t("switcher.newProject") }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: t("sidebar.switcher.label") }),
      ).toBeNull(),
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
  it("offers a member no New project row, including on an attached workspace", async () => {
    setup({ role: "member" });
    const popover = await openSwitcher();
    await waitFor(() =>
      expect(group(popover, "switcher.group.all")).not.toBeNull(),
    );
    expect(
      within(popover).queryByRole("button", { name: t("switcher.newProject") }),
    ).toBeNull();
  });

  // AC 12-20
  it("hides New project on an attached workspace where the viewer is a member", async () => {
    setup();
    const popover = await openSwitcher();
    await waitFor(() =>
      expect(
        within(popover).getByRole("button", { name: t("switcher.newProject") }),
      ).toBeTruthy(),
    );
    await userEvent.hover(popover.querySelector("[data-workspace-row=beta]")!);
    await waitFor(() =>
      expect(
        within(popover).queryByRole("button", {
          name: t("switcher.newProject"),
        }),
      ).toBeNull(),
    );
  });
});
