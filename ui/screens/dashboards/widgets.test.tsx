// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  IY,
  workspace,
  workspaceDataOf,
} from "../../../tests/views/fixture.js";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { GitHubApiProvider, type GitHubApi } from "../../lib/github-api.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { syncFailure } from "../../lib/sync-failure.js";
import { t } from "../../strings/index.js";
import { renderInRouter } from "../testing/render.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { DashboardsApiProvider } from "./api.js";
import { readWidgetConfig } from "./config.js";
import { pulseLevels } from "./widgets/pulse.js";
import { axisLabels } from "./widgets/throughput.js";
import { WidgetBody } from "./widgets/index.js";
import type { WidgetActions, WidgetContext } from "./widgets/shared.js";
import type { FilterSet } from "../../../packages/filters/src/index.js";
import type { BurnupResult } from "./api.js";
import { FakeDashboardsApi } from "./testing/fake-dashboards-api.js";

vi.mock("@powerhousedao/reactor-browser", async (original) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    original,
  ),
);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const widthOf = (px: number) =>
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);

const context: WidgetContext = {
  workspaceId: "workspace-1",
  projectId: null,
  slug: "acme",
  projectKey: null,
  today: "2026-12-04",
  timeZone: "UTC",
  cyclesOn: false,
};

function show(
  api: FakeDashboardsApi,
  type: string,
  config: Record<string, unknown> = {},
  options: {
    github?: GitHubApi;
    data?: ReturnType<typeof workspaceDataOf>;
    actions?: WidgetActions;
    context?: Partial<WidgetContext>;
  } = {},
) {
  const body: ReactNode = (
    <WidgetBody
      widget={{
        id: "w",
        type,
        title: null,
        x: 0,
        y: 0,
        w: 6,
        h: 6,
        config: JSON.stringify({ version: 1, ...config }),
      }}
      context={{ ...context, ...options.context }}
      signal={0}
      actions={options.actions}
    />
  );
  const github = options.github;
  return renderInRouter(
    <WorkspaceProvider data={options.data ?? workspaceDataOf(workspace)}>
      <IndexApiProvider api={new FakeIndexApi()}>
        <DashboardsApiProvider api={api}>
          <TooltipProvider>
            {github ? (
              <GitHubApiProvider api={github}>{body}</GitHubApiProvider>
            ) : (
              body
            )}
          </TooltipProvider>
        </DashboardsApiProvider>
      </IndexApiProvider>
    </WorkspaceProvider>,
  );
}

describe("widget bodies", () => {
  it("shows the count with the measure it was asked in", async () => {
    const api = new FakeDashboardsApi();
    api.count = { value: 12, measure: "POINTS" };
    show(api, "issue_count", { measure: "POINTS" });
    expect((await screen.findByTestId("issue-count-value")).textContent).toBe(
      "12",
    );
    expect(screen.getByText(t("dashboards.points"))).toBeTruthy();
    expect(api.callsOf("issueCount")[0].input).toMatchObject({
      measure: "POINTS",
      query: {
        workspaceId: "workspace-1",
        today: "2026-12-04",
        timeZone: "UTC",
      },
    });
  });

  it("lists breakdown bars with their labels and values", async () => {
    const api = new FakeDashboardsApi();
    api.bars = [
      { key: "a", label: "Todo", color: "#111111", value: 4 },
      { key: "b", label: "Done", color: null, value: 0 },
    ];
    show(api, "breakdown", { by: "STATUS" });
    const todo = await screen.findByText("Todo");
    expect(within(todo.closest("li")!).getByText("4")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    expect(api.callsOf("issueBreakdown")[0].input).toMatchObject({
      by: "STATUS",
    });
  });

  it("says there is nothing to show for an empty breakdown", async () => {
    show(new FakeDashboardsApi(), "breakdown");
    expect(await screen.findByText(t("dashboards.empty"))).toBeTruthy();
  });

  it("draws throughput weeks and asks for the configured number", async () => {
    const api = new FakeDashboardsApi();
    api.weeks = [
      { weekStart: "2026-11-23", created: 3, completed: 1 },
      { weekStart: "2026-11-30", created: 2, completed: 2 },
    ];
    show(api, "throughput", { granularity: "WEEK", weeks: 8 });
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(api.callsOf("throughput")[0].input).toMatchObject({ weeks: 8 });
    expect(api.callsOf("throughputDays")).toHaveLength(0);
  });

  it("draws throughput per day unless the widget says weeks, 12 days by default", async () => {
    const api = new FakeDashboardsApi();
    api.days = [
      { day: "2026-12-03", created: 3, completed: 1 },
      { day: "2026-12-04", created: 2, completed: 2 },
    ];
    show(api, "throughput");
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(api.callsOf("throughputDays")[0].input).toMatchObject({ days: 12 });
    expect(api.callsOf("throughput")).toHaveLength(0);
  });

  it("colors pulse cells by quartile among the non-empty ones", () => {
    const levels = pulseLevels([
      { start: "a", cells: [0, 1, 2, 3] },
      { start: "b", cells: [4, 5, 6, 100] },
    ]);
    expect(levels).toEqual([
      [0, 1, 1, 2],
      [2, 3, 3, 4],
    ]);
  });

  it("renders pulse cells with their level", async () => {
    const api = new FakeDashboardsApi();
    api.pulseColumns = [{ start: "2026-12-01T00:00:00.000Z", cells: [0, 3] }];
    widthOf(560);
    show(api, "pulse", { granularity: "HOUR", who: "ME" });
    await waitFor(() =>
      expect(document.querySelectorAll("[data-level]")).toHaveLength(2),
    );
    expect(api.callsOf("pulse")[0].input).toMatchObject({
      unit: "HOUR",
      who: "ME",
      columns: 40,
    });
  });

  it.each([
    [14 * 7, 7],
    [20, 1],
    [14 * 100, 60],
  ])(
    "asks for as many pulse columns as fit a %ipx widget",
    async (px, columns) => {
      const api = new FakeDashboardsApi();
      widthOf(px);
      show(api, "pulse");
      await waitFor(() => expect(api.callsOf("pulse")).toHaveLength(1));
      expect(api.callsOf("pulse")[0].input).toMatchObject({ columns });
    },
  );

  it("lists the activity feed asking only for the chosen families", async () => {
    const api = new FakeDashboardsApi();
    api.feed = [
      {
        id: "1",
        issueId: "t1",
        issueKey: "IY-1",
        issueTitle: "A",
        type: "comment_added",
        family: "COMMENT",
        actor: {
          kind: "HUMAN",
          address: workspace.members[0].address,
          agentId: null,
          label: null,
        },
        at: "2026-12-04T10:00:00.000Z",
        summary: {},
      },
    ];
    show(api, "activity_feed", { types: ["COMMENT"] });
    const row = (await screen.findByText("Alice")).closest("button")!;
    expect(row.textContent).toContain(
      `Alice ${t("dashboards.activity.verb.COMMENT")} IY-1 A`,
    );
    expect(api.callsOf("activityFeed")[0].input).toMatchObject({
      options: { families: ["COMMENT"] },
    });
  });

  it("shows initiative progress and a health badge", async () => {
    const api = new FakeDashboardsApi();
    api.initiatives = [
      {
        id: "i1",
        title: "Ship planning",
        status: "ACTIVE",
        targetDate: "2026-12-31",
        health: "AT_RISK",
        noHealth: null,
        elapsed: 0.5,
        progress: { total: 10, completed: 4, canceled: 2 },
      },
    ];
    show(api, "initiative_progress");
    expect(await screen.findByText("Ship planning")).toBeTruthy();
    expect(api.callsOf("initiativeProgress")[0].input).toMatchObject({
      ids: null,
      status: ["PLANNED", "ACTIVE"],
    });
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText(t("dashboards.health.AT_RISK"))).toBeTruthy();
  });

  it("asks for the named initiatives, with no status filter, when some are picked", async () => {
    const api = new FakeDashboardsApi();
    show(api, "initiative_progress", { initiativeIds: ["i1"] });
    await waitFor(() =>
      expect(api.callsOf("initiativeProgress")).toHaveLength(1),
    );
    expect(api.callsOf("initiativeProgress")[0].input).toMatchObject({
      ids: ["i1"],
      status: null,
    });
  });

  it("keeps the last data and says it is offline when the network drops", async () => {
    const api = new FakeDashboardsApi();
    show(api, "issue_count");
    await screen.findByTestId("issue-count-value");
    api.failNext = "NETWORK";
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText(/Offline · updated/)).toBeTruthy();
    expect(screen.getByTestId("issue-count-value").textContent).toBe("7");
  });
});

describe("github_sync_health", () => {
  function data() {
    const view = workspaceDataOf(workspace);
    const project = view.projects.find((p) => p.header.id === IY.id)!;
    Object.assign(project.state.global, {
      repositories: [
        {
          id: "r1",
          host: "github.com",
          owner: "acme",
          name: "api",
          githubRepoId: 1,
          connectionId: "c1",
          syncMode: "TWO_WAY",
          intakeStatusId: "iy-todo",
          importClosedSince: null,
          isDefault: true,
          publishNewIssues: false,
        },
      ],
      syncStatus: [
        {
          repositoryId: "r1",
          lastSyncedAt: "2026-12-01T00:00:00.000Z",
          lastError: "rate limited",
          openGitHubIssueCount: 3,
        },
      ],
    });
    return view;
  }

  it("lists each bound repository with mode, error, GitHub issues and conflicts", async () => {
    const api = new FakeDashboardsApi();
    api.conflicts = [
      { projectId: IY.id, githubRepo: "acme/api", linked: 5, conflicts: 2 },
    ];
    show(api, "github_sync_health", {}, { data: data() });
    const row = await waitFor(() => {
      const found = document.querySelector('[data-repository="acme/api"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(row.textContent).toContain(syncFailure("rate limited").title);
    expect(row.textContent).not.toContain("rate limited");
    expect(row.textContent).toContain(t("dashboards.github.mode.TWO_WAY"));
    expect(row.textContent).toContain(
      t("dashboards.github.conflictCount", { count: 2 }),
    );
    expect(row.textContent).toContain("3");
    expect(api.callsOf("githubConflictCounts")[0].input).toMatchObject({
      workspaceId: "workspace-1",
    });
  });

  it("prefers the live last sync and open GitHub issues when the owner answers", async () => {
    const api = new FakeDashboardsApi();
    const github = {
      status: () =>
        Promise.resolve({
          repositories: [
            {
              repositoryId: "r1",
              projectId: IY.id,
              lastRunAt: null,
              lastSyncedAt: new Date().toISOString(),
              nextRunAt: null,
              error: null,
              pausedUntil: null,
              importing: null,
              openGitHubIssueCount: 9,
            },
          ],
          connections: [],
          deviceFlow: false,
        }),
    } as unknown as GitHubApi;
    show(api, "github_sync_health", {}, { data: data(), github });
    const row = await waitFor(() => {
      const found = document.querySelector('[data-repository="acme/api"]');
      expect(found?.textContent).toContain("9");
      return found as HTMLElement;
    });
    expect(row.textContent).not.toContain(t("dashboards.github.never"));
  });

  it("says no repositories are bound when there are none", async () => {
    show(new FakeDashboardsApi(), "github_sync_health");
    expect(await screen.findByText(t("dashboards.github.empty"))).toBeTruthy();
  });
});

describe("a config read for the widgets", () => {
  it("falls back to the defaults for a burnup with a bad source", () => {
    const read = readWidgetConfig("burnup", JSON.stringify({ source: "NOPE" }));
    expect(read.kind === "ok" && read.values.source).toBe("CYCLE");
  });
});

const openFilters: FilterSet = {
  version: 1,
  match: "all",
  conditions: [
    {
      id: "open",
      field: "statusCategory",
      op: "is_not",
      values: ["COMPLETED", "CANCELED"],
    },
  ],
};

/** 61 days whose open count (scope − completed) rises by one a day, ending at `last`. */
function burnOf(last: number): BurnupResult {
  return {
    measure: "COUNT",
    days: Array.from({ length: 61 }, (_, i) => ({
      date: `d${i}`,
      scope: last - 60 + i + 5,
      started: 0,
      completed: 5,
    })),
    unestimated: 0,
    endDate: null,
    forecast: null,
    noForecast: null,
  };
}

describe("issue_count tile", () => {
  it("opens the widget's issues when the number is clicked", async () => {
    const drill = vi.fn();
    show(new FakeDashboardsApi(), "issue_count", {}, { actions: { drill } });
    const tile = await screen.findByRole("button", {
      name: t("dashboards.tile.open", { value: "7" }),
    });
    tile.click();
    expect(drill).toHaveBeenCalledWith(openFilters);
  });

  it("is plain text while there is nowhere to open it, as in edit mode", async () => {
    show(new FakeDashboardsApi(), "issue_count");
    await screen.findByTestId("issue-count-value");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the week's change and a sparkline for the open count", async () => {
    const api = new FakeDashboardsApi();
    api.burn = burnOf(7);
    show(api, "issue_count");
    const delta = await screen.findByTestId("issue-count-delta");
    expect(delta.textContent).toBe(`+7${t("dashboards.tile.vsWeek")}`);
    expect(screen.getByTestId("issue-count-sparkline")).toBeTruthy();
    expect(api.callsOf("burnup")[0].input).toMatchObject({
      source: { kind: "ALL" },
      measure: "COUNT",
    });
  });

  it("hides the trend when the series ends on another number than the tile", async () => {
    const api = new FakeDashboardsApi();
    api.burn = burnOf(9);
    show(api, "issue_count");
    await screen.findByTestId("issue-count-value");
    await waitFor(() => expect(api.callsOf("burnup")).toHaveLength(1));
    expect(screen.queryByTestId("issue-count-delta")).toBeNull();
  });

  it("keeps the number when the trend fails", async () => {
    const api = new FakeDashboardsApi();
    const burnup = vi
      .spyOn(api, "burnup")
      .mockRejectedValue(Object.assign(new Error("X"), { code: "INTERNAL" }));
    show(api, "issue_count");
    expect((await screen.findByTestId("issue-count-value")).textContent).toBe(
      "7",
    );
    await waitFor(() => expect(burnup).toHaveBeenCalled());
    expect(screen.queryByTestId("issue-count-delta")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks for no trend when the filters can't be drawn from history", async () => {
    const api = new FakeDashboardsApi();
    show(api, "issue_count", {
      filters: {
        version: 1,
        match: "all",
        conditions: [
          { id: "a", field: "dueDate", op: "before", values: ["today"] },
          openFilters.conditions[0],
        ],
      },
    });
    await screen.findByTestId("issue-count-value");
    expect(api.callsOf("burnup")).toHaveLength(0);
    expect(screen.getByText(t("dashboards.tile.late"))).toBeTruthy();
  });

  it("asks for the trend once for several tiles on one page", async () => {
    const api = new FakeDashboardsApi();
    api.burn = burnOf(7);
    const tile = (id: string, filters: unknown) => (
      <WidgetBody
        key={id}
        widget={{
          id,
          type: "issue_count",
          title: null,
          x: 0,
          y: 0,
          w: 3,
          h: 2,
          config: JSON.stringify({ version: 1, filters }),
        }}
        context={context}
        signal={0}
      />
    );
    renderInRouter(
      <WorkspaceProvider data={workspaceDataOf(workspace)}>
        <DashboardsApiProvider api={api}>
          {tile("a", openFilters)}
          {tile("b", {
            version: 1,
            match: "all",
            conditions: [
              {
                id: "s",
                field: "statusCategory",
                op: "is",
                values: ["STARTED"],
              },
            ],
          })}
          {tile("c", {
            version: 1,
            match: "all",
            conditions: [
              { id: "c", field: "completed", op: "after", values: ["today-7"] },
            ],
          })}
        </DashboardsApiProvider>
      </WorkspaceProvider>,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("issue-count-value")).toHaveLength(3),
    );
    expect(api.callsOf("burnup")).toHaveLength(1);
    expect(api.callsOf("throughputDays")).toHaveLength(1);
  });

  it("compares a completed tile with the window before, from each day's completions", async () => {
    const api = new FakeDashboardsApi();
    api.count = { value: 4, measure: "COUNT" };
    api.days = Array.from({ length: 36 }, (_, i) => ({
      day: new Date(Date.UTC(2026, 9, 30 + i)).toISOString().slice(0, 10),
      created: 0,
      completed: i === 35 ? 4 : i === 28 ? 3 : 0,
    }));
    show(api, "issue_count", {
      filters: {
        version: 1,
        match: "all",
        conditions: [
          { id: "c", field: "completed", op: "after", values: ["today-7"] },
        ],
      },
    });
    const delta = await screen.findByTestId("issue-count-delta");
    expect(delta.textContent).toBe(
      `+1${t("dashboards.tile.vsDays", { count: 7 })}`,
    );
    expect(api.callsOf("throughputDays")[0].input).toMatchObject({ days: 36 });
    expect(api.callsOf("burnup")).toHaveLength(0);
  });
});

describe("breakdown rows", () => {
  it("open the widget's filters narrowed to the row, and only rows that name a filter value", async () => {
    const api = new FakeDashboardsApi();
    api.bars = [
      { key: "STARTED", label: "Started", color: null, value: 4 },
      { key: "other", label: "Other", color: null, value: 2 },
    ];
    const drill = vi.fn();
    show(api, "breakdown", { by: "STATUS" }, { actions: { drill } });
    const started = (await screen.findByText("Started")).closest("li")!;
    within(started).getByRole("button").click();
    expect(drill).toHaveBeenCalledWith({
      version: 1,
      match: "all",
      conditions: [
        { id: "drill", field: "statusCategory", op: "is", values: ["STARTED"] },
      ],
    });
    const other = screen.getByText("Other").closest("li")!;
    expect(within(other).queryByRole("button")).toBeNull();
    expect(screen.getByText("67%")).toBeTruthy();
  });

  it("says no issues match and offers Edit filters to a member", async () => {
    const editFilters = vi.fn();
    show(
      new FakeDashboardsApi(),
      "breakdown",
      {},
      { actions: { editFilters } },
    );
    expect(await screen.findByText(t("dashboards.empty"))).toBeTruthy();
    screen.getByRole("button", { name: t("dashboards.editFilters") }).click();
    expect(editFilters).toHaveBeenCalled();
  });
});

describe("throughput", () => {
  it("labels each week, hatches the current one and averages the complete weeks", async () => {
    const api = new FakeDashboardsApi();
    api.weeks = [
      { weekStart: "2026-11-23", created: 3, completed: 1 },
      { weekStart: "2026-11-30", created: 2, completed: 3 },
    ];
    show(api, "throughput", { granularity: "WEEK" });
    const week = await screen.findByRole("button", {
      name: t("dashboards.throughput.weekSoFar", {
        date: "Nov 30",
        created: 2,
        completed: 3,
      }),
    });
    expect(week.dataset.current).toBe("true");
    expect(
      screen.getByText(t("dashboards.throughput.average", { average: "1.0" })),
    ).toBeTruthy();
  });

  it("labels each day, hatches today and averages the days before it", async () => {
    const api = new FakeDashboardsApi();
    api.days = [
      { day: "2026-12-02", created: 1, completed: 4 },
      { day: "2026-12-03", created: 3, completed: 1 },
      { day: "2026-12-04", created: 2, completed: 3 },
    ];
    show(api, "throughput");
    const today = await screen.findByRole("button", {
      name: t("dashboards.throughput.daySoFar", {
        date: "Dec 4",
        created: 2,
        completed: 3,
      }),
    });
    expect(today.dataset.current).toBe("true");
    const before = screen.getByRole("button", {
      name: t("dashboards.throughput.day", {
        date: "Dec 3",
        created: 3,
        completed: 1,
      }),
    });
    expect(before.dataset.current).toBeUndefined();
    expect(
      screen.getAllByRole("button").filter((bar) => bar.tabIndex === 0),
    ).toEqual([today]);
    today.focus();
    fireEvent.keyDown(today, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(before);
    expect(before.tabIndex).toBe(0);
    expect(today.tabIndex).toBe(-1);
    expect(
      screen.getByText(
        t("dashboards.throughput.averageDay", { average: "2.5" }),
      ),
    ).toBeTruthy();
  });

  it("puts day numbers under the bars, the month on its first label, and only Mondays past 16 bars", () => {
    const days = (start: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        start: new Date(Date.parse(start) + i * 86_400_000)
          .toISOString()
          .slice(0, 10),
        created: 0,
        completed: 0,
      }));
    const text = (label: { month: string | null; day: number | null }) =>
      [label.month, label.day].filter((part) => part !== null).join(" ");
    expect(axisLabels(days("2026-11-29", 4), "DAY").map(text)).toEqual([
      "Nov 29",
      "30",
      "Dec 1",
      "2",
    ]);
    expect(
      axisLabels(days("2026-11-25", 17), "DAY").map(text).filter(Boolean),
    ).toEqual(["Nov 30", "Dec 7"]);
  });
});
