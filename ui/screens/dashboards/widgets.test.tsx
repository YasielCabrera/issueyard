// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  IY,
  workspace,
  workspaceDataOf,
} from "../../../tests/views/fixture.js";
import { GitHubApiProvider, type GitHubApi } from "../../lib/github-api.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { renderInRouter } from "../testing/render.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { DashboardsApiProvider } from "./api.js";
import { readWidgetConfig } from "./config.js";
import { pulseLevels } from "./widgets/pulse.js";
import { WidgetBody } from "./widgets/index.js";
import type { WidgetContext } from "./widgets/shared.js";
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
      context={context}
      signal={0}
    />
  );
  const github = options.github;
  return renderInRouter(
    <WorkspaceProvider data={options.data ?? workspaceDataOf(workspace)}>
      <IndexApiProvider api={new FakeIndexApi()}>
        <DashboardsApiProvider api={api}>
          {github ? (
            <GitHubApiProvider api={github}>{body}</GitHubApiProvider>
          ) : (
            body
          )}
        </DashboardsApiProvider>
      </IndexApiProvider>
    </WorkspaceProvider>,
  );
}

describe("widget bodies", () => {
  it("shows the count with the measure it was asked in", async () => {
    const api = new FakeDashboardsApi();
    api.count = { value: 12, measure: "POINTS" };
    show(api, "ticket_count", { measure: "POINTS" });
    expect((await screen.findByTestId("ticket-count-value")).textContent).toBe(
      "12",
    );
    expect(screen.getByText(t("dashboards.points"))).toBeTruthy();
    expect(api.callsOf("ticketCount")[0].input).toMatchObject({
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
    expect(api.callsOf("ticketBreakdown")[0].input).toMatchObject({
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
    show(api, "throughput", { weeks: 8 });
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(api.callsOf("throughput")[0].input).toMatchObject({ weeks: 8 });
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
        ticketId: "t1",
        ticketKey: "IY-1",
        ticketTitle: "A",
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
    expect(
      await screen.findByText(
        t("dashboards.activity.COMMENT", { actor: "Alice", ticket: "IY-1" }),
      ),
    ).toBeTruthy();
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
    show(api, "ticket_count");
    await screen.findByTestId("ticket-count-value");
    api.failNext = "NETWORK";
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText(/Offline · updated/)).toBeTruthy();
    expect(screen.getByTestId("ticket-count-value").textContent).toBe("7");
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
          publishNewTickets: false,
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
    expect(row.textContent).toContain("rate limited");
    expect(row.textContent).toContain(t("dashboards.github.mode.TWO_WAY"));
    expect(row.textContent).toContain("2 / 5");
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
