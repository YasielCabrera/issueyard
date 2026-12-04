// @vitest-environment happy-dom
// The header breadcrumb (12 §4.2): each screen of M1 and M2 names its own
// segments, every segment but the last is a link, and a narrow header folds
// the earliest segments first so the current page stays readable.
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { PHDocument } from "document-model";
import { act, useEffect, useState } from "react";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { WorkspaceViewsProvider } from "../../ui/lib/workspace-shell.js";
import type { WorkspaceData } from "../../ui/lib/workspace.js";
import {
  ALICE,
  project,
  ticket,
  workspace,
} from "../../ui/screens/testing/documents.js";
import {
  collapsedCount,
  HeaderBreadcrumb,
  type BreadcrumbSource,
} from "../../ui/shell/breadcrumb.js";
import {
  AllTicketsCrumbs,
  MyTicketsCrumbs,
  ProjectViewCrumbs,
  projectSettingsCrumbs,
  TicketCrumbs,
  workspaceSettingsCrumbs,
} from "../../ui/shell/route-crumbs.js";
import { t } from "../../ui/strings/index.js";

const tl = project({ key: "TL", name: "Ticket landia" });
const root12 = ticket({ projectId: tl.header.id, number: 12, id: "tk-root" });
const mid20 = ticket({ projectId: tl.header.id, number: 20, id: "tk-mid" });
mid20.state.global.parentId = root12.header.id;
const leaf42 = ticket({ projectId: tl.header.id, number: 42, id: "tk-leaf" });
leaf42.state.global.parentId = mid20.header.id;
const waiting = ticket({ projectId: tl.header.id, id: "k3f9waiting" });

function savedView(id: string, name: string, projectId: string | null) {
  return {
    header: { id },
    state: {
      global: {
        name,
        icon: null,
        scope: projectId
          ? { kind: "PROJECT", projectId }
          : { kind: "WORKSPACE", projectId: null },
        private: false,
        ownerAddress: ALICE,
        position: 1,
        layout: "BOARD",
        filters: JSON.stringify({ version: 1, match: "all", conditions: [] }),
        display: "{}",
      },
    },
    operations: { global: [] },
  } as unknown as PHDocument;
}

const views = [
  savedView("view-bugs", "Bugs", tl.header.id),
  savedView("view-urgent", "Urgent everywhere", null),
];

function data(tickets = [root12, mid20, leaf42, waiting]): WorkspaceData {
  return {
    driveId: "drive-1",
    slug: "acme",
    workspace: workspace({ name: "Acme", slug: "acme" }),
    projects: [tl],
    tickets,
    plans: [],
    me: ALICE,
    role: "owner",
    roleFor: () => "owner",
    folders: new Map(),
  };
}

const ROUTES: [string, BreadcrumbSource | undefined][] = [
  ["$workspace/$projectKey", ProjectViewCrumbs],
  ["$workspace/$projectKey/view/$viewId", ProjectViewCrumbs],
  ["$workspace/my", MyTicketsCrumbs],
  ["$workspace/all", AllTicketsCrumbs],
  ["$workspace/all/view/$viewId", AllTicketsCrumbs],
  ["$workspace/ticket/$ticketKey", TicketCrumbs],
  ["$workspace/settings/members", workspaceSettingsCrumbs("members")],
  ["$workspace/settings/preferences", workspaceSettingsCrumbs("preferences")],
  ["$workspace/$projectKey/settings/labels", projectSettingsCrumbs("labels")],
  ["$workspace/inbox", undefined],
];

/** Replaces the workspace the shell holds, as a document update does. */
let setWorkspace: (next: WorkspaceData) => void = () => {};

function Shell(props: { initial: WorkspaceData }) {
  const [workspaceData, set] = useState(props.initial);
  useEffect(() => {
    setWorkspace = set;
  }, []);
  return (
    <WorkspaceProvider data={workspaceData}>
      <WorkspaceViewsProvider views={views}>
        <TooltipProvider>
          <header>
            <HeaderBreadcrumb />
          </header>
          <Outlet />
        </TooltipProvider>
      </WorkspaceViewsProvider>
    </WorkspaceProvider>
  );
}

function renderAt(url: string, workspaceData = data()) {
  const rootRoute = createRootRoute({
    component: () => <Shell initial={workspaceData} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren(
      ROUTES.map(([path, breadcrumb]) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          staticData: breadcrumb ? { breadcrumb } : {},
          component: () => null,
        }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

const trail = () =>
  screen.findByRole("navigation", { name: t("breadcrumb.label") });

/** The trail as text, `›` between segments, links marked with their href. */
async function readTrail() {
  const nav = await trail();
  return [...nav.querySelectorAll("ol:not([aria-hidden]) > li")]
    .filter((li) => li.getAttribute("data-slot") === "breadcrumb-item")
    .map((li) => {
      const link = li.querySelector("a");
      return link
        ? `${link.textContent} <${link.getAttribute("href")}>`
        : li.textContent;
    });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the header breadcrumb", () => {
  it("shows Project › All on a project's list and board", async () => {
    renderAt("/acme/tl");
    expect(await readTrail()).toEqual(["Ticket landia </acme/TL>", "All"]);
  });

  it("shows the active saved view's name on a project's saved view", async () => {
    renderAt("/acme/TL/view/view-bugs");
    expect(await readTrail()).toEqual(["Ticket landia </acme/TL>", "Bugs"]);
  });

  it("names the workspace-level views", async () => {
    renderAt("/acme/my");
    expect(await readTrail()).toEqual(["My tickets"]);
    cleanup();
    renderAt("/acme/all");
    expect(await readTrail()).toEqual(["All tickets"]);
    cleanup();
    renderAt("/acme/all/view/view-urgent");
    expect(await readTrail()).toEqual([
      "All tickets </acme/all>",
      "Urgent everywhere",
    ]);
  });

  it("shows Project › parent keys › TL-42 on the ticket page, each ancestor a link", async () => {
    renderAt("/acme/ticket/TL-42");
    expect(await readTrail()).toEqual([
      "Ticket landia </acme/TL>",
      "TL-12 </acme/ticket/TL-12>",
      "TL-20 </acme/ticket/TL-20>",
      "TL-42",
    ]);
    const current = (await trail()).querySelector("[aria-current=page]");
    expect(current?.textContent).toBe("TL-42");
  });

  it("shows a provisional key as the panel does and changes it in place when the number arrives", async () => {
    renderAt("/acme/ticket/k3f9waiting");
    expect(await readTrail()).toEqual(["Ticket landia </acme/TL>", "TL-·k3f9"]);
    const shown = (await trail()).querySelector("[data-provisional]");
    expect(shown?.textContent).toBe("TL-·k3f9");
    expect(shown?.className).toContain("text-muted-foreground");
    await userEvent.hover(shown!);
    expect(
      (await screen.findAllByText(t("ticket.key.provisional"))).length,
    ).toBeGreaterThan(0);

    const numbered = structuredClone(waiting);
    numbered.state.global.number = 43;
    const nav = await trail();
    act(() => setWorkspace(data([root12, numbered])));
    expect(await trail()).toBe(nav);
    expect(await readTrail()).toEqual(["Ticket landia </acme/TL>", "TL-43"]);
    expect((await trail()).querySelector("[data-provisional]")).toBeNull();
  });

  it("shows Settings › page on workspace and account settings", async () => {
    renderAt("/acme/settings/members");
    expect(await readTrail()).toEqual([
      "Settings </acme/settings/general>",
      "Members",
    ]);
    cleanup();
    renderAt("/acme/settings/preferences");
    expect(await readTrail()).toEqual([
      "Settings </acme/settings/general>",
      "Profile and preferences",
    ]);
  });

  it("shows Project › Settings › page on project settings", async () => {
    renderAt("/acme/TL/settings/labels");
    expect(await readTrail()).toEqual([
      "Ticket landia </acme/TL>",
      "Settings </acme/TL/settings/general>",
      "Labels",
    ]);
  });

  it("shows nothing on a screen that names no segments", async () => {
    renderAt("/acme/inbox");
    await act(() => Promise.resolve());
    expect(
      screen.queryByRole("navigation", { name: t("breadcrumb.label") }),
    ).toBeNull();
  });
});

describe("truncation from the start", () => {
  it("folds the fewest earliest segments that make the rest fit", () => {
    // Segments start at 50, 180 and 246 and the last ends at 286; the
    // ellipsis and its separator take 50 in front.
    const lefts = [50, 180, 246];
    expect(collapsedCount(lefts, 286, 50, 300)).toBe(0);
    expect(collapsedCount(lefts, 286, 50, 236)).toBe(0);
    expect(collapsedCount(lefts, 286, 50, 235)).toBe(1);
    expect(collapsedCount(lefts, 286, 50, 156)).toBe(1);
    expect(collapsedCount(lefts, 286, 50, 155)).toBe(2);
    expect(collapsedCount(lefts, 286, 50, 10)).toBe(2);
    expect(collapsedCount([0], 40, 50, 10)).toBe(0);
  });

  // Text is 8 px a character, the ellipsis 24 px, a separator 14 px, gaps 6 px.
  function stubLayout(available: number) {
    const width = (el: Element) =>
      el.hasAttribute("data-ellipsis-ruler")
        ? 24
        : el.getAttribute("data-slot") === "breadcrumb-separator"
          ? 14
          : el.textContent.length * 8;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        let left = 0;
        for (const sibling of this.parentElement?.children ?? []) {
          if (sibling === this) break;
          left += width(sibling) + 6;
        }
        const w = width(this);
        return DOMRect.fromRect({ x: left, y: 0, width: w, height: 20 });
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.getAttribute("data-slot") === "breadcrumb" ? available : 0;
      },
    );
  }

  const visible = async () => {
    const nav = await trail();
    return [
      ...nav.querySelectorAll(
        "ol:not([aria-hidden]) > [data-slot=breadcrumb-item]",
      ),
    ].map((li) => li.textContent);
  };

  it("shows every segment when they fit", async () => {
    stubLayout(400);
    renderAt("/acme/ticket/TL-42");
    expect(await visible()).toEqual([
      "Ticket landia",
      "TL-12",
      "TL-20",
      "TL-42",
    ]);
    expect(
      screen.queryByRole("button", { name: t("breadcrumb.earlier") }),
    ).toBeNull();
  });

  it("folds the project first, then the earliest ancestors, and keeps the current key", async () => {
    // Ruler: ellipsis 0, separator 30, project 50 (104 wide), separator 160,
    // TL-12 180, separator 226, TL-20 246, separator 292, TL-42 312 to 352.
    stubLayout(250);
    renderAt("/acme/ticket/TL-42");
    expect(await visible()).toEqual(["More", "TL-12", "TL-20", "TL-42"]);
    cleanup();
    stubLayout(180);
    renderAt("/acme/ticket/TL-42");
    expect(await visible()).toEqual(["More", "TL-20", "TL-42"]);
    cleanup();
    stubLayout(60);
    renderAt("/acme/ticket/TL-42");
    expect(await visible()).toEqual(["More", "TL-42"]);
  });

  it("lists the folded segments as links in the ellipsis menu", async () => {
    stubLayout(180);
    renderAt("/acme/ticket/TL-42");
    await userEvent.click(
      await screen.findByRole("button", { name: t("breadcrumb.earlier") }),
    );
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((a) => `${a.textContent} <${a.getAttribute("href")}>`),
    ).toEqual(["Ticket landia </acme/TL>", "TL-12 </acme/ticket/TL-12>"]);
  });
});
