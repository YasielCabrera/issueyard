// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspace } from "../../../tests/views/fixture.js";
import { resetReactor } from "../../../tests/views/reactor-mock.js";
import { t } from "../../strings/index.js";
import { writeWidgetConfig } from "./config.js";
import {
  dashboardDocument,
  renderDashboards,
} from "../../../tests/harness/dashboards/harness.js";

vi.mock("@powerhousedao/reactor-browser", async (original) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    original,
  ),
);

beforeEach(() => resetReactor());
afterEach(() => {
  cleanup();
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
});

const guest = { ...workspace, role: "guest" as const };

const widget = (
  id: string,
  extra: Record<string, unknown> = {},
  box = { x: 0, y: 0, w: 3, h: 3 },
) => ({
  id,
  type: "issue_count",
  title: id,
  ...box,
  config: writeWidgetConfig({}, {}),
  ...extra,
});

const cells = () =>
  [...document.querySelectorAll<HTMLElement>("[data-widget-id]")].map((el) => ({
    id: el.dataset.widgetId,
    x: Number(el.dataset.x),
    y: Number(el.dataset.y),
    w: Number(el.dataset.w),
    h: Number(el.dataset.h),
  }));

const byId = () =>
  Object.fromEntries(cells().map((c) => [c.id, c])) as Record<
    string,
    { id: string; x: number; y: number; w: number; h: number } | undefined
  >;

const pathname = (router: { state: { location: { pathname: string } } }) =>
  router.state.location.pathname;

/** Opens d1 with widgets a and b in edit mode, with the Add widget panel. */
async function editWithCatalogOpen() {
  const user = userEvent.setup();
  const view = renderDashboards({
    documents: [
      dashboardDocument("d1", {
        widgets: [widget("a"), widget("b", {}, { x: 3, y: 0, w: 3, h: 3 })],
      }),
    ],
    dashboardId: "d1",
  });
  await screen.findByRole("region", { name: "a" });
  await user.click(
    screen.getByRole("button", { name: t("dashboards.edit.start") }),
  );
  await user.click(
    screen.getByRole("button", { name: t("dashboards.edit.addWidget") }),
  );
  return { user, view };
}

/** Saves a removed widget after someone else saved the layout. */
async function saveOverRemoteLayout() {
  const user = userEvent.setup();
  const view = renderDashboards({
    documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
    dashboardId: "d1",
  });
  await screen.findByRole("region", { name: "a" });
  await user.click(
    screen.getByRole("button", { name: t("dashboards.edit.start") }),
  );
  await user.click(
    screen.getByRole("button", { name: t("dashboards.edit.remove") }),
  );
  act(() =>
    view.remote("d1", {
      type: "SET_LAYOUT",
      scope: "global",
      id: "remote-1",
      timestampUtcMs: new Date().toISOString(),
      input: {
        widgets: [widget("theirs")],
        expectedRevision: 0,
        at: new Date().toISOString(),
      },
    }),
  );
  await user.click(
    screen.getByRole("button", { name: t("dashboards.edit.save") }),
  );
  return { user, view };
}

describe("Edit layout", () => {
  // AC 11-18
  it("sends one SET_LAYOUT for an added and a resized widget", async () => {
    const { user, view } = await editWithCatalogOpen();
    await user.click(
      await screen.findByRole("button", {
        name: new RegExp(t("dashboards.type.breakdown") + ".*"),
      }),
    );
    const handle = screen.getAllByRole("separator", {
      name: t("dashboards.edit.resize"),
    })[0];
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0 });
    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 4, clientY: 0 }),
      );
      window.dispatchEvent(new PointerEvent("pointerup"));
    });
    expect(cells().find((c) => c.id === "a")!.w).toBe(5);
    expect(cells()).toHaveLength(3);

    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.save") }),
    );
    await waitFor(() => expect(view.written).toHaveLength(1));
    expect(view.written[0].type).toBe("SET_LAYOUT");
    const saved = (
      view.written[0].input as { widgets: { id: string; w: number }[] }
    ).widgets;
    expect(saved).toHaveLength(3);
    expect(saved.find((saved) => saved.id === "a")!.w).toBe(5);
  }, 30_000);

  // AC 11-18
  it("Discard restores the saved layout", async () => {
    const { user, view } = await editWithCatalogOpen();
    await user.click(
      await screen.findByRole("button", {
        name: new RegExp(t("dashboards.type.throughput") + ".*"),
      }),
    );
    expect(cells()).toHaveLength(3);
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.discard") }),
    );
    expect(cells()).toHaveLength(2);
    expect(view.written).toEqual([]);
  }, 30_000);

  it("drops a widget dragged from the Add widget panel on the cell under the pointer, pushing the others down", async () => {
    await editWithCatalogOpen();
    const entry = await screen.findByRole("button", {
      name: new RegExp(t("dashboards.type.breakdown") + ".*"),
    });
    const grid = screen.getByTestId("dashboard-grid");
    // 12 columns of 100 px pitch and rows of 56 px.
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 1176, height: 600 }),
    );
    fireEvent.pointerDown(entry, { button: 0, clientX: 900, clientY: 300 });
    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 400, clientY: 100 }),
      );
    });
    act(() => {
      grid.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          clientX: 350,
          clientY: 10,
        }),
      );
    });
    await waitFor(() => expect(cells()).toHaveLength(3));
    const dropped = cells().find((c) => c.id !== "a" && c.id !== "b")!;
    expect([dropped.x, dropped.y]).toEqual([3, 0]);
    expect(byId().b!.y).toBeGreaterThan(0);
    expect(byId().a).toMatchObject({ x: 0, y: 0 });
  }, 30_000);

  // AC 11-19
  it("asks Reload or Overwrite when someone saved first, and Overwrite resends against the new revision", async () => {
    const { user, view } = await saveOverRemoteLayout();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(t("dashboards.stale.title"))).toBeTruthy();
    await user.click(
      within(dialog).getByRole("button", {
        name: t("dashboards.stale.overwrite"),
      }),
    );
    await waitFor(() =>
      expect(
        view.documents()[0].state.global as {
          widgets: unknown[];
          layoutRevision: number;
        },
      ).toMatchObject({ widgets: [], layoutRevision: 2 }),
    );
  });

  // AC 11-19
  it("Reload drops the draft and shows their layout", async () => {
    const { user } = await saveOverRemoteLayout();
    await user.click(
      await screen.findByRole("button", { name: t("dashboards.stale.reload") }),
    );
    expect(await screen.findByRole("region", { name: "theirs" })).toBeTruthy();
  });

  it("offers no editing to a guest", async () => {
    renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
      dashboardId: "d1",
      data: guest,
    });
    await screen.findByRole("region", { name: "a" });
    expect(
      screen.queryByRole("button", { name: t("dashboards.edit.start") }),
    ).toBeNull();
  });
});

describe("Overview", () => {
  // AC 11-28
  it("shows the default layout at the listed positions while the scope has no dashboard", async () => {
    renderDashboards({ dashboardId: "overview" });
    await screen.findByRole("region", { name: t("dashboards.overview.open") });
    const by = byId();
    expect(by["overview-open"]).toMatchObject({ x: 0, y: 0, w: 3, h: 2 });
    expect(by["overview-progress"]).toMatchObject({ x: 3, y: 0 });
    expect(by["overview-overdue"]).toMatchObject({ x: 6, y: 0 });
    expect(by["overview-completed"]).toMatchObject({ x: 9, y: 0 });
    expect(by["overview-breakdown"]).toMatchObject({ x: 0, y: 2, w: 6, h: 5 });
    expect(by["overview-throughput"]).toMatchObject({ x: 6, y: 2, w: 6, h: 5 });
    expect(by["overview-initiatives"]).toMatchObject({
      x: 0,
      y: 7,
      w: 6,
      h: 6,
    });
    expect(by["overview-activity"]).toMatchObject({ x: 6, y: 7, w: 6, h: 6 });
    expect(by["overview-burnup"]).toBeUndefined();
  });

  // AC 11-28
  it("lays a project's Overview out with and without cycles", async () => {
    renderDashboards({ dashboardId: "overview", projectKey: "IY" });
    await screen.findByRole("region", { name: t("dashboards.overview.open") });
    let by = byId();
    expect(by["overview-breakdown"]).toBeDefined();
    expect(by["overview-recent"]).toMatchObject({ x: 0, y: 7, w: 6, h: 6 });
    expect(by["overview-activity"]).toMatchObject({ x: 6, y: 7, w: 6, h: 6 });
    expect(by["overview-burnup"]).toBeUndefined();
    cleanup();
    renderDashboards({
      dashboardId: "overview",
      projectKey: "IY",
      data: {
        ...workspace,
        projects: workspace.projects.map((p) =>
          p.key === "IY"
            ? { ...p, features: { ...p.features, cycles: true } }
            : p,
        ),
      },
    });
    await screen.findByRole("region", { name: t("dashboards.overview.open") });
    by = byId();
    expect(by["overview-burnup"]).toMatchObject({ x: 0, y: 7, w: 6, h: 6 });
    expect(by["overview-recent"]).toMatchObject({ x: 6, y: 7, w: 6, h: 6 });
    expect(by["overview-activity"]).toMatchObject({
      x: 0,
      y: 13,
      w: 12,
      h: 6,
    });
  });

  // AC 11-28
  it("saving an edit creates one document named Overview and moves to its route", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({ dashboardId: "overview" });
    await screen.findByRole("region", { name: t("dashboards.overview.open") });
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.start") }),
    );
    await user.click(
      screen.getAllByRole("button", { name: t("dashboards.edit.remove") })[0],
    );
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.save") }),
    );
    await waitFor(() =>
      expect(pathname(view.router)).toBe("/acme/dashboards/created-1"),
    );
    expect(
      view.written.filter((w) => w.type === "INIT_DASHBOARD"),
    ).toHaveLength(1);
    expect(view.documents()[0].state.global).toMatchObject({
      name: "Overview",
    });
  });

  // AC 12-18
  it("renders at the overview route while the scope is empty and redirects once a dashboard exists", async () => {
    renderDashboards({ dashboardId: "overview" });
    expect(
      await screen.findByRole("region", {
        name: t("dashboards.overview.open"),
      }),
    ).toBeTruthy();
    cleanup();
    const view = renderDashboards({
      dashboardId: "overview",
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
    });
    await waitFor(() =>
      expect(pathname(view.router)).toBe("/acme/dashboards/d1"),
    );
  });

  // AC 12-18
  it("the index goes to the first dashboard, else to overview", async () => {
    const empty = renderDashboards({});
    await waitFor(() =>
      expect(pathname(empty.router)).toBe("/acme/dashboards/overview"),
    );
    cleanup();
    const filled = renderDashboards({
      documents: [
        dashboardDocument("d2", { name: "Later", position: 2 }),
        dashboardDocument("d1", { name: "First", position: 1 }),
      ],
    });
    await waitFor(() =>
      expect(pathname(filled.router)).toBe("/acme/dashboards/d1"),
    );
  });
});

describe("Open as view", () => {
  it("does not offer Open as view on throughput", async () => {
    const user = userEvent.setup();
    renderDashboards({ dashboardId: "overview" });
    const region = await screen.findByRole("region", {
      name: t("dashboards.type.throughput"),
    });
    await user.click(
      within(region).getByRole("button", { name: t("dashboards.widget.menu") }),
    );
    expect(
      await screen.findByRole("menuitem", {
        name: t("dashboards.widget.refresh"),
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", {
        name: t("dashboards.widget.openAsView"),
      }),
    ).toBeNull();
  });
});

describe("Widget config on the page", () => {
  // AC 11-30
  it("renders a widget with an unknown key and keeps the key when the layout is saved", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({
      documents: [
        dashboardDocument("d1", {
          widgets: [
            widget("a", {
              config: JSON.stringify({
                version: 1,
                measure: "COUNT",
                future: 5,
              }),
            }),
          ],
        }),
      ],
      dashboardId: "d1",
    });
    expect(await screen.findByTestId("issue-count-value")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.start") }),
    );
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.settings") }),
    );
    const title = await screen.findByLabelText(t("dashboards.edit.title"));
    await user.clear(title);
    await user.type(title, "Renamed");
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.save") }),
    );
    await waitFor(() => expect(view.written).toHaveLength(1));
    const saved = (
      view.written[0].input as { widgets: { title: string; config: string }[] }
    ).widgets[0];
    expect(saved.title).toBe("Renamed");
    expect(JSON.parse(saved.config)).toMatchObject({ future: 5 });
  });

  // AC 11-30
  it("renders a widget whose config has a higher version as Unsupported widget", async () => {
    renderDashboards({
      documents: [
        dashboardDocument("d1", {
          widgets: [widget("a", { config: JSON.stringify({ version: 2 }) })],
        }),
      ],
      dashboardId: "d1",
    });
    expect(await screen.findByText(t("dashboards.unsupported"))).toBeTruthy();
  });

  it("renders an unknown widget type as Unsupported widget", async () => {
    renderDashboards({
      documents: [
        dashboardDocument("d1", {
          widgets: [widget("a", { type: "sparkline" })],
        }),
      ],
      dashboardId: "d1",
    });
    expect(await screen.findByText(t("dashboards.unsupported"))).toBeTruthy();
  });

  // AC 11-20
  it("shows no-access instead of numbers when the widget names something the viewer can't read", async () => {
    renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
      dashboardId: "d1",
      prepare: (api) => {
        api.failNext = "NOT_FOUND";
      },
    });
    expect(await screen.findByText(t("dashboards.noAccess"))).toBeTruthy();
    expect(screen.queryByTestId("issue-count-value")).toBeNull();
  });
});

describe("Widget freshness", () => {
  it("shows an error with Retry for a failed widget and loads again on Retry", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
      dashboardId: "d1",
      prepare: (api) => {
        api.failNext = "RATE_LIMITED";
      },
    });
    await screen.findByRole("alert");
    await user.click(
      screen.getByRole("button", { name: t("dashboards.retry") }),
    );
    expect(await screen.findByTestId("issue-count-value")).toBeTruthy();
    expect(view.api.callsOf("issueCount")).toHaveLength(2);
  });

  it("loads again on Refresh in the widget's menu", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
      dashboardId: "d1",
    });
    await screen.findByTestId("issue-count-value");
    await user.click(
      screen.getByRole("button", { name: t("dashboards.widget.menu") }),
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: t("dashboards.widget.refresh"),
      }),
    );
    await waitFor(() => expect(view.api.callsOf("issueCount")).toHaveLength(2));
  });

  it("refreshes after the index's change feed ticks, debounced by 5 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = renderDashboards({
        documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
        dashboardId: "d1",
      });
      await screen.findByTestId("issue-count-value");
      const before = view.api.callsOf("issueCount").length;
      act(() => {
        view.index.push({
          cursor: "1",
          changes: [{ kind: "ISSUE", id: "x", projectId: null }],
          reset: false,
        });
        view.index.push({
          cursor: "2",
          changes: [{ kind: "ISSUE", id: "y", projectId: null }],
          reset: false,
        });
      });
      await act(() => vi.advanceTimersByTimeAsync(4_000));
      expect(view.api.callsOf("issueCount")).toHaveLength(before);
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(view.api.callsOf("issueCount")).toHaveLength(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Page freshness", () => {
  it("says when the widgets were read and Refresh all loads every widget again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = renderDashboards({
        documents: [
          dashboardDocument("d1", {
            widgets: [widget("a"), widget("b", {}, { x: 3, y: 0, w: 3, h: 2 })],
          }),
        ],
        dashboardId: "d1",
      });
      await waitFor(() =>
        expect(screen.getAllByTestId("issue-count-value")).toHaveLength(2),
      );
      const fresh = await screen.findByTestId("dashboard-freshness");
      expect(fresh.textContent).toBe(t("dashboards.fresh.justNow"));
      await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
      expect(fresh.textContent).toMatch(/^Updated 3\s?m/);

      fireEvent.click(
        screen.getByRole("button", { name: t("dashboards.fresh.refreshAll") }),
      );
      await waitFor(() =>
        expect(view.api.callsOf("issueCount")).toHaveLength(4),
      );
      await waitFor(() =>
        expect(screen.getByTestId("dashboard-freshness").textContent).toBe(
          t("dashboards.fresh.justNow"),
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the page is offline while a widget shows data it couldn't refresh", async () => {
    const view = renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [widget("a")] })],
      dashboardId: "d1",
    });
    await screen.findByTestId("issue-count-value");
    view.api.failNext = "NETWORK";
    fireEvent.click(
      screen.getByRole("button", { name: t("dashboards.fresh.refreshAll") }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("dashboard-freshness").textContent).toMatch(
        /^Offline · updated/,
      ),
    );
  });
});

describe("Empty states", () => {
  it("a dashboard with no widgets explains itself and Add widget opens the catalog in edit mode", async () => {
    const user = userEvent.setup();
    renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [] })],
      dashboardId: "d1",
    });
    expect(await screen.findByText(t("dashboards.blank.title"))).toBeTruthy();
    expect(screen.queryByTestId("dashboard-grid")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: t("dashboards.edit.addWidget") }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: t("dashboards.edit.addWidget"),
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: t("dashboards.edit.save"),
        hidden: true,
      }),
    ).toBeTruthy();
  });

  it("a guest sees the same words without the button", async () => {
    renderDashboards({
      documents: [dashboardDocument("d1", { widgets: [] })],
      dashboardId: "d1",
      data: guest,
    });
    expect(await screen.findByText(t("dashboards.blank.title"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("dashboards.edit.addWidget") }),
    ).toBeNull();
  });

  it("Edit filters on an empty widget opens its settings in edit mode", async () => {
    const user = userEvent.setup();
    renderDashboards({
      documents: [
        dashboardDocument("d1", {
          widgets: [
            widget("a", { type: "breakdown" }, { x: 0, y: 0, w: 6, h: 5 }),
          ],
        }),
      ],
      dashboardId: "d1",
    });
    await user.click(
      await screen.findByRole("button", { name: t("dashboards.editFilters") }),
    );
    expect(
      await screen.findByLabelText(t("dashboards.config.filters")),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("dashboards.edit.discard") }),
    ).toBeTruthy();
  });
});

describe("Tabs", () => {
  it("lists the scope's dashboards in position order and creates, renames, duplicates and deletes", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({
      documents: [
        dashboardDocument("d2", { name: "Second", position: 2 }),
        dashboardDocument("d1", { name: "First", position: 1 }),
        dashboardDocument("p1", {
          name: "Elsewhere",
          scope: { kind: "PROJECT", projectId: "project-iy" },
        }),
      ],
      dashboardId: "d1",
    });
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["First", "Second"]);

    await user.click(
      screen.getByRole("button", {
        name: t("dashboards.tab.menu", { name: "First" }),
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: t("dashboards.tab.rename") }),
    );
    const input = await screen.findByLabelText(t("dashboards.name"));
    await user.clear(input);
    await user.type(input, "Renamed");
    await user.click(
      screen.getByRole("button", { name: t("dashboards.save") }),
    );
    await waitFor(() =>
      expect(view.written.some((w) => w.type === "SET_DASHBOARD_DETAILS")).toBe(
        true,
      ),
    );

    await user.click(
      screen.getByRole("button", {
        name: t("dashboards.tab.menu", { name: "Renamed" }),
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: t("dashboards.tab.duplicate"),
      }),
    );
    await waitFor(() =>
      expect(pathname(view.router)).toBe("/acme/dashboards/created-1"),
    );
    expect(view.documents().at(-1)!.state.global).toMatchObject({
      name: t("dashboards.tab.copyName", { name: "Renamed" }),
    });

    await user.click(screen.getByRole("button", { name: t("dashboards.new") }));
    await user.type(
      await screen.findByLabelText(t("dashboards.name")),
      "Fresh",
    );
    await user.click(
      screen.getByRole("button", { name: t("dashboards.create") }),
    );
    await waitFor(() =>
      expect(pathname(view.router)).toBe("/acme/dashboards/created-2"),
    );

    await user.click(screen.getByRole("tab", { name: "Second" }));
    await waitFor(() =>
      expect(pathname(view.router)).toBe("/acme/dashboards/d2"),
    );
    await user.click(
      screen.getByRole("button", {
        name: t("dashboards.tab.menu", { name: "Second" }),
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: t("dashboards.tab.delete") }),
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: t("dashboards.tab.delete"),
      }),
    );
    await waitFor(() =>
      expect(
        view.index.calls.some((c) => c.method === "deleteWorkspaceDocument"),
      ).toBe(true),
    );
  });

  it("shows the options menu on the active tab only", async () => {
    const user = userEvent.setup();
    renderDashboards({
      documents: [
        dashboardDocument("d1", { name: "First", position: 1 }),
        dashboardDocument("d2", { name: "Second", position: 2 }),
      ],
      dashboardId: "d1",
    });
    await screen.findAllByRole("tab");
    expect(
      screen.getByRole("button", {
        name: t("dashboards.tab.menu", { name: "First" }),
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: t("dashboards.tab.menu", { name: "Second" }),
      }),
    ).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Second" }));
    expect(
      await screen.findByRole("button", {
        name: t("dashboards.tab.menu", { name: "Second" }),
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: t("dashboards.tab.menu", { name: "First" }),
      }),
    ).toBeNull();
  });

  it("is not found for a dashboard the scope doesn't have", async () => {
    renderDashboards({ documents: [], dashboardId: "nope" });
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});
