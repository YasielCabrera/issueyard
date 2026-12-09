// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetReactor } from "../../../tests/views/reactor-mock.js";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import type { MemberInfo } from "../views/model/workspace.js";
import { t } from "../../strings/index.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { DashboardsApiProvider } from "../dashboards/api.js";
import { FakeDashboardsApi } from "../dashboards/testing/fake-dashboards-api.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { AT, apply, documentStore, project } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { CycleDetail, parseCycleSearch, type CycleTab } from "./detail.js";
import { FakeCyclesApi } from "./testing/fake-cycles-api.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    orig,
  ),
);

afterEach(() => {
  cleanup();
  resetReactor();
  vi.useRealTimers();
});

function setup(tab: CycleTab, today?: string, estimates = false) {
  const base = project({ key: "IY" });
  const store = documentStore<ProjectDocument, ProjectAction>(
    Project,
    apply(Project, base, [
      Project.actions.setFeatures({
        features: { ...base.state.global.features, cycles: true, estimates },
        at: AT,
      }),
      Project.actions.addCycle({
        id: "c1",
        name: "Sprint 1",
        goal: "Ship the board",
        startDate: "2026-12-10",
        endDate: "2026-12-23",
        at: AT,
      }),
    ]),
  );
  const api = new FakeCyclesApi(
    () => ({
      projectId: store.document.header.id,
      cycles: store.document.state.global.cycles,
    }),
    [
      { id: "a", cycleId: "c1", category: "COMPLETED" },
      { id: "b", cycleId: "c1", category: "STARTED" },
    ],
    () => "2026-12-10",
  );
  const tabs: CycleTab[] = [];
  const dashboards = new FakeDashboardsApi();
  dashboards.burn = {
    ...dashboards.burn,
    endDate: "2026-12-23",
    days: [
      { date: "2026-12-10", scope: 2, started: 1, completed: 1 },
      { date: "2026-12-11", scope: 2, started: 2, completed: 1 },
    ],
  };
  const index = new FakeIndexApi();
  api.feed = index.push.bind(index);
  const detail = (
    current: CycleTab,
    onTab: (tab: CycleTab) => void = (next) => tabs.push(next),
    cycleId = "c1",
  ) => (
    <CycleDetail
      project={store.document}
      workspaceId="ws"
      members={[
        {
          address: AT_ADDRESS,
          handle: "alice",
          displayName: "Alice Adams",
          avatarUrl: null,
          githubLogin: null,
        },
      ]}
      role="member"
      dispatch={store.dispatch}
      api={api}
      cycleId={cycleId}
      tab={current}
      onTab={onTab}
      today={today}
      tickets={() => <p>the tickets of this cycle</p>}
    />
  );
  const view = (current: CycleTab) => (
    <DashboardsApiProvider api={dashboards}>
      <IndexApiProvider api={index}>{detail(current)}</IndexApiProvider>
    </DashboardsApiProvider>
  );
  return { view, detail, tabs, dashboards, api, store, index };
}

const AT_ADDRESS = "0xabc0000000000000000000000000000000000001";

describe("cycle detail", { timeout: 30_000 }, () => {
  // AC 09-20
  it("opens on the tab the URL names, also after a reload, and writes the tab it is switched to", async () => {
    const { detail, dashboards } = setup("progress", "2026-12-10");
    const mount = (path: string) => {
      const root = createRootRoute();
      function Screen() {
        const { tab } = parseCycleSearch(useSearch({ strict: false }));
        const navigate = useNavigate();
        return (
          <DashboardsApiProvider api={dashboards}>
            {detail(
              tab ?? "tickets",
              (next) => void navigate({ search: { tab: next } as never }),
            )}
          </DashboardsApiProvider>
        );
      }
      const route = createRoute({
        getParentRoute: () => root,
        path: "/cycles/$cycleId",
        validateSearch: parseCycleSearch,
        component: Screen,
      });
      const router = createRouter({
        routeTree: root.addChildren([route]),
        history: createMemoryHistory({ initialEntries: [path] }),
      });
      const view = render(
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>,
      );
      return { router, view };
    };
    const selected = async (name: string) =>
      (await screen.findByRole("tab", { name })).getAttribute("aria-selected");

    const first = mount("/cycles/c1?tab=progress");
    expect(await selected(t("cycles.detail.progress"))).toBe("true");
    expect(screen.queryByText("the tickets of this cycle")).toBeNull();
    first.view.unmount();

    const reloaded = mount("/cycles/c1?tab=progress");
    expect(await selected(t("cycles.detail.progress"))).toBe("true");
    await userEvent.click(
      screen.getByRole("tab", { name: t("cycles.detail.tickets") }),
    );
    await waitFor(() =>
      expect(reloaded.router.state.location.search).toEqual({
        tab: "tickets",
      }),
    );
    expect(await screen.findByText("the tickets of this cycle")).toBeTruthy();
    reloaded.view.unmount();

    mount("/cycles/c1?tab=burnup");
    expect(await selected(t("cycles.detail.tickets"))).toBe("true");
  });

  // AC 09-20
  it("draws the burn-up of this cycle, in counts without the estimates feature", async () => {
    const { view, dashboards } = setup("progress", "2026-12-10");
    renderInRouter(view("progress"));
    expect(
      await screen.findByRole("img", { name: t("dashboards.burnup.label") }),
    ).toBeTruthy();
    expect(dashboards.callsOf("burnup")[0].input).toMatchObject({
      source: { kind: "CYCLE", cycleId: "c1" },
      measure: "COUNT",
    });
    expect(
      screen.queryByRole("button", { name: t("cycles.measure.POINTS") }),
    ).toBeNull();
  });

  it("offers Points with the estimates feature and sends the measure to the chart", async () => {
    const { view, dashboards } = setup("progress", "2026-12-10", true);
    renderInRouter(view("progress"));
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.measure.POINTS") }),
    );
    await waitFor(() =>
      expect(dashboards.callsOf("burnup").at(-1)?.input).toMatchObject({
        source: { kind: "CYCLE", cycleId: "c1" },
        measure: "POINTS",
      }),
    );
  });

  it("names assignees by member, not address", async () => {
    const { view, api } = setup("progress", "2026-12-10");
    api.assignees = [
      {
        assignee: { address: AT_ADDRESS, githubLogin: null },
        total: 2,
        completed: 1,
        points: 0,
        completedPoints: 0,
      },
    ];
    renderInRouter(view("progress"));
    expect(await screen.findByText("Alice Adams")).toBeTruthy();
    expect(screen.queryByText(AT_ADDRESS)).toBeNull();
  });

  // AC 09-5
  it("shows a cycle added a moment ago once the index has caught up", async () => {
    const { store, api, detail, index } = setup("tickets", "2026-12-10");
    store.dispatch(
      Project.actions.addCycle({
        id: "c2",
        name: "Sprint 2",
        startDate: "2026-12-24",
        endDate: "2026-12-31",
        at: AT,
      }),
    );
    api.documentChanged();
    renderInRouter(
      <IndexApiProvider api={index}>
        {detail("tickets", undefined, "c2")}
      </IndexApiProvider>,
    );
    expect(await screen.findByText("Sprint 2")).toBeTruthy();
    expect(screen.queryByText(t("cycles.detail.notFound"))).toBeNull();
  });

  it("explains that cycles are off instead of opening the cycle", async () => {
    const { store, detail } = setup("tickets", "2026-12-10");
    store.dispatch(
      Project.actions.setFeatures({
        features: { ...store.document.state.global.features, cycles: false },
        at: AT,
      }),
    );
    renderInRouter(detail("tickets"));
    expect(await screen.findByText(t("cycles.off.title"))).toBeTruthy();
    expect(screen.queryByTestId("cycle-state")).toBeNull();
  });

  // AC 09-20
  it("reads the tab from the URL: tickets by default, progress when named, and nothing else", () => {
    const read = (tab: unknown) => parseCycleSearch({ tab });
    expect(read("progress")).toEqual({ tab: "progress" });
    expect(read("tickets")).toEqual({ tab: "tickets" });
    expect(read("burnup")).toEqual({ tab: undefined });
    expect(read(undefined)).toEqual({ tab: undefined });
  });

  // AC 09-3
  it("shows a cycle starting today as Active by Connect's UTC date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T00:30:00.000Z"));
    const { view } = setup("tickets");
    renderInRouter(view("tickets"));
    const badge = await screen.findByTestId("cycle-state");
    expect(badge.textContent).toBe(t("cycles.state.ACTIVE"));
    await waitFor(() =>
      expect(
        screen.getByText(
          t("cycles.progress.detail", { percent: 50, completed: 1, total: 2 }),
        ),
      ).toBeTruthy(),
    );
  });

  it("calls a cycle that hasn't started Upcoming", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T23:30:00.000Z"));
    const { view } = setup("tickets");
    renderInRouter(view("tickets"));
    expect((await screen.findByTestId("cycle-state")).textContent).toBe(
      t("cycles.state.UPCOMING"),
    );
  });
});
