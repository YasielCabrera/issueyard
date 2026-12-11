// @vitest-environment happy-dom
// Cycles and initiatives in the issue views (09 "Cycles on issues and in
// views", "Issues and projects", "Features"): Connect's UTC date decides the
// cycle states, a deleted cycle is "No cycle", a cycle stays in its project,
// every initiative write links the project, and a feature that is off hides
// its grouping and column.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import { InitiativesApiProvider } from "../../ui/screens/initiatives/api.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "../../ui/screens/initiatives/testing/fake-initiatives-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import {
  IssueWriterProvider,
  type IssueWriter,
} from "../../ui/screens/issue/writer.js";
import { useInitiatives } from "../../ui/screens/views/data/use-initiatives.js";
import { useIssueList } from "../../ui/screens/views/data/use-issue-list.js";
import { composeGroups } from "../../ui/screens/views/model/compose.js";
import {
  defaultDisplay,
  hideOffFeatures,
  restoreHidden,
} from "../../ui/screens/views/model/display.js";
import { planBulk, planGroupMove } from "../../ui/screens/views/model/edits.js";
import {
  matchContext,
  matchesFilters,
  type FilterSet,
} from "../../ui/screens/views/model/filters.js";
import { groupKeysOf } from "../../ui/screens/views/model/groups.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import type { ProjectInfo } from "../../ui/screens/views/model/workspace.js";
import { clearGestures } from "../../ui/screens/views/undo/undo-stack.js";
import { useViewEdits } from "../../ui/screens/views/undo/use-view-edits.js";
import { t } from "../../ui/strings/index.js";
import { OPS, IY, row, workspace, workspaceDataOf } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => {
  stubLayout();
  // The first render of a view is slow on a busy machine.
  configure({ asyncUtilTimeout: 10_000 });
});
afterEach(() => {
  cleanup();
  resetReactor();
  clearGestures();
});

const cycle = (id: string, startDate: string, endDate: string) =>
  ({
    id,
    name: id,
    goal: null,
    startDate,
    endDate,
    completedAt: null,
  }) as unknown as ProjectInfo["cycles"][number];

const planning = (cycles: boolean) => ({
  ...workspace,
  projects: [
    {
      ...IY,
      features: { ...IY.features, cycles },
      cycles: [
        cycle("now", "2026-12-10", "2026-12-23"),
        cycle("next", "2026-12-24", "2027-01-06"),
      ],
    },
    {
      ...OPS,
      features: { ...OPS.features, cycles },
      cycles: [cycle("ops-now", "2026-12-10", "2026-12-23")],
    },
  ],
});

const set = (...conditions: FilterSet["conditions"]): FilterSet => ({
  version: 1,
  match: "all",
  conditions,
});
const cycleIs = (...values: unknown[]) =>
  set({ id: "c", field: "cycle", op: "is", values: values as never });

const WORKSPACE = { kind: "workspace" } as const;

describe("cycle states on Connect's UTC date", () => {
  // AC 09-3
  it("calls a cycle that starts today in UTC Active before the local day has turned", () => {
    const data = planning(true);
    // 00:30 UTC on Dec 10 is still Dec 9 in the Americas.
    const context = matchContext(
      data,
      WORKSPACE,
      new Date("2026-12-10T00:30:00.000Z"),
    );
    expect(context.cycleState(IY.id, "now")).toBe("ACTIVE");
    expect(context.cycleState(IY.id, "next")).toBe("UPCOMING");
    const active = cycleIs("status:ACTIVE");
    expect(matchesFilters(row({ cycleId: "now" }), [active], context)).toBe(
      true,
    );
    expect(matchesFilters(row({ cycleId: "next" }), [active], context)).toBe(
      false,
    );
    expect(
      matchesFilters(
        row({ cycleId: "next" }),
        [cycleIs("status:UPCOMING")],
        context,
      ),
    ).toBe(true);
  });

  // AC 09-19
  it("keeps a cycle that starts tomorrow in UTC Upcoming, whatever the client's local day", () => {
    const context = matchContext(
      planning(true),
      WORKSPACE,
      new Date("2026-12-09T23:59:00.000Z"),
    );
    expect(context.cycleState(IY.id, "now")).toBe("UPCOMING");
    expect(
      matchesFilters(
        row({ cycleId: "now" }),
        [cycleIs("status:ACTIVE")],
        context,
      ),
    ).toBe(false);
    expect(
      matchesFilters(
        row({ cycleId: "now" }),
        [cycleIs("status:UPCOMING")],
        context,
      ),
    ).toBe(true);
  });
});

describe("a cycleId that matches no cycle", () => {
  const data = planning(true);
  const context = matchContext(
    data,
    WORKSPACE,
    new Date("2026-12-10T12:00:00Z"),
  );
  const gone = row({ cycleId: "deleted-long-ago" });

  // AC 09-8
  it("groups, matches and drops as No cycle", () => {
    expect(groupKeysOf(gone, "cycle", data, WORKSPACE)).toEqual(["cycle:none"]);
    expect(matchesFilters(gone, [cycleIs(null)], context)).toBe(true);
    expect(matchesFilters(gone, [cycleIs("deleted-long-ago")], context)).toBe(
      false,
    );
    const plan = planGroupMove({
      rows: [gone],
      field: "cycle",
      from: "cycle:none",
      to: "cycle:none",
      sortKeys: null,
      workspaceScope: true,
      data,
    });
    expect(plan.edits[0].actions[0].input).toMatchObject({ cycleId: null });
  });

  // AC 09-8
  it("shows the index's group of a deleted cycle merged into No cycle", () => {
    const group = (key: string, count: number) => ({
      key,
      subKey: null,
      count,
      estimateSum: null,
      rows: Array.from({ length: count }, () =>
        row({ cycleId: key.slice(6) === "none" ? undefined : key.slice(6) }),
      ),
      endCursor: null,
      hasMore: false,
    });
    const groups = composeGroups({
      groups: [
        group("cycle:now", 1),
        group("cycle:gone", 2),
        group("cycle:none", 3),
      ],
      overlays: new Map(),
      group: "cycle",
      subGroup: "none",
      ordering: { field: "manual", direction: "asc" },
      showEmptyGroups: false,
      filterSets: [],
      match: context,
      data,
      scope: WORKSPACE,
    });
    expect(groups.map((g) => [g.key, g.count, g.rows.length])).toEqual([
      ["cycle:now", 1, 1],
      ["cycle:none", 5, 5],
    ]);
  });
});

describe("a cycle belongs to one project", () => {
  const data = planning(true);

  // AC 09-3
  it("refuses a drop or a bulk choice of another project's cycle, and accepts its own", () => {
    const mine = row();
    const move = (to: string) =>
      planGroupMove({
        rows: [mine],
        field: "cycle",
        from: "cycle:none",
        to,
        sortKeys: null,
        workspaceScope: true,
        data,
      });
    expect(move("cycle:ops-now").edits).toEqual([]);
    expect(move("cycle:ops-now").skipped[0].reason).toEqual({
      kind: "otherProjectCycle",
    });
    expect(move("cycle:now").edits).toHaveLength(1);
    const bulk = (value: string) =>
      planBulk([mine], { kind: "cycle", value }, true, data);
    expect(bulk("ops-now").edits).toEqual([]);
    expect(bulk("next").edits).toHaveLength(1);
  });

  // AC 09-3
  it("offers the cycles in the context menu only when every target is in one project", async () => {
    const index = new FakeIndexApi();
    const a = row({ title: "Alpha" });
    const b = row({ title: "Bravo", projectId: OPS.id });
    index.rows = [a, b];
    renderView({
      index,
      data: planning(true),
      scope: WORKSPACE,
      fixed: [
        {
          id: "all",
          label: "All",
          fixedFilters: [],
          base: { ...fixedBase("board"), layout: "table" as const },
        },
      ],
      path: "/acme/all",
    });
    const rowOf = (title: string) =>
      screen
        .getAllByTestId("issue-row")
        .find((r) => r.textContent?.includes(title))!;
    await screen.findByText("Alpha");
    const alpha = rowOf("Alpha");
    fireEvent.contextMenu(alpha);
    expect(
      within(await screen.findByRole("menu")).getByText(t("views.menu.cycle")),
    ).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(alpha, { ctrlKey: true });
    fireEvent.click(rowOf("Bravo"), { ctrlKey: true });
    fireEvent.contextMenu(alpha);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByText(t("views.menu.cycle"))).toBeNull();
  });
});

describe("the cycles a bulk choice offers", () => {
  // AC 09-3
  it("take today from Connect's UTC date, not the local day", async () => {
    // 23:30 UTC on Dec 9 is already Dec 10 east of UTC.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T23:30:00.000Z"));
    try {
      const data = planning(true);
      data.projects[0].cycles = [
        cycle("ends-today", "2026-11-26", "2026-12-09"),
        cycle("later", "2026-12-10", "2026-12-23"),
      ] as never;
      const index = new FakeIndexApi();
      index.rows = [row({ title: "Alpha" })];
      renderView({
        index,
        data,
        fixed: [
          {
            id: "all",
            label: "All",
            fixedFilters: [],
            base: { ...fixedBase("board"), layout: "table" as const },
          },
        ],
      });
      await screen.findByText("Alpha");
      fireEvent.click(screen.getByTestId("issue-row"), { ctrlKey: true });
      const bar = await screen.findByTestId("bulk-bar");
      await userEvent.click(within(bar).getByText(t("views.menu.cycle")));
      const menu = await screen.findByRole("menu");
      expect(within(menu).getByText("ends-today")).toBeTruthy();
      expect(within(menu).getByText("later")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a feature that is off", () => {
  // AC 09-15
  it("hides the grouping and the column, and brings them back with the feature", () => {
    const stored = defaultDisplay(1);
    stored.table.group = "cycle";
    stored.table.properties = ["priority", "cycle"];
    stored.board.subGroup = "cycle";
    const off = { cycles: false, initiatives: true };
    const shown = hideOffFeatures(stored, off);
    expect(shown.table.group).toBe("status");
    expect(shown.table.properties).toEqual(["priority"]);
    expect(shown.board.subGroup).toBe("none");
    // An edit of the shown display keeps what was hidden.
    const edited = restoreHidden(
      { ...shown, table: { ...shown.table, showEmptyGroups: true } },
      stored,
      off,
    );
    expect(edited.table.showEmptyGroups).toBe(true);
    expect(edited.table.group).toBe("cycle");
    expect(edited.table.properties).toEqual(["priority", "cycle"]);
    expect(edited.board.subGroup).toBe("cycle");
    expect(hideOffFeatures(edited, { cycles: true, initiatives: true })).toBe(
      edited,
    );
  });

  // AC 09-15
  it("leaves Cycle out of the Display panel while the feature is off, and offers it when on", async () => {
    for (const on of [false, true]) {
      const index = new FakeIndexApi();
      renderView({ index, data: planning(on) });
      fireEvent.click(
        await screen.findByRole("button", { name: t("views.toolbar.display") }),
      );
      const group = await screen.findByLabelText<HTMLSelectElement>(
        t("views.display.group"),
      );
      expect(
        [...group.options].some(
          (o) => o.textContent === t("views.groupBy.cycle"),
        ),
      ).toBe(on);
      expect(
        screen.queryByRole("button", { name: t("views.property.cycle") }) !==
          null,
      ).toBe(on);
      cleanup();
    }
  });

  // AC 09-15
  it("groups the board by cycle when the feature is on, with a deleted cycle under No cycle", async () => {
    const index = new FakeIndexApi();
    index.rows = [
      row({ title: "In sprint", cycleId: "now" }),
      row({ title: "Orphan", cycleId: "deleted-long-ago" }),
      row({ title: "Loose" }),
    ];
    const base = fixedBase("board");
    renderView({
      index,
      data: planning(true),
      fixed: [
        {
          id: "all",
          label: "All",
          fixedFilters: [],
          base: {
            ...base,
            display: {
              ...base.display,
              board: { ...base.display.board, group: "cycle" },
            },
          },
        },
      ],
    });
    await screen.findByText("In sprint");
    const noCycle = screen
      .getAllByText(t("views.group.noCycle"))
      .map((el) => el.closest("[data-testid]"));
    expect(noCycle.length).toBeGreaterThan(0);
    const column = screen.getByText("Orphan").closest("section, [role=group]");
    expect(column?.textContent).toContain("Loose");
  });
});

describe("an issue's initiative", () => {
  function setup(options: { initiatives?: boolean } = {}) {
    const api = new FakeInitiativesApi();
    api.rows = [
      initiativeRow({ id: "other", title: "Platform", projectIds: [OPS.id] }),
      initiativeRow({ id: "linked", title: "Launch", projectIds: [IY.id] }),
    ];
    const executed: { documentId: string; types: string[]; input: unknown }[] =
      [];
    const writer = {
      newIssueId: () => Promise.resolve("new-1"),
      createIssue: () => Promise.resolve(),
      execute: (
        documentId: string,
        actions: { type: string; input: unknown }[],
      ) => {
        executed.push({
          documentId,
          types: actions.map((a) => a.type),
          input: actions[0].input,
        });
        return Promise.resolve();
      },
      moveNode: () => Promise.resolve(),
    } as unknown as IssueWriter;
    const data = {
      ...workspace,
      projects: workspace.projects.map((p) => ({
        ...p,
        features: { ...p.features, initiatives: options.initiatives ?? true },
      })),
    };
    const index = new FakeIndexApi();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceProvider data={workspaceDataOf(data)}>
        <IssueWriterProvider writer={writer}>
          <InitiativesApiProvider api={api}>
            <IndexApiProvider api={index}>
              {children}
              <Toaster />
            </IndexApiProvider>
          </InitiativesApiProvider>
        </IssueWriterProvider>
      </WorkspaceProvider>
    );
    const hook = renderHook(
      () => {
        const list = useIssueList(null);
        return useViewEdits({
          data,
          list,
          scope: { kind: "project", projectId: IY.id },
        });
      },
      { wrapper },
    );
    return { executed, hook, data };
  }

  const dropInto = (
    initiative: string,
    rows: ReturnType<typeof row>[],
    data: never,
  ) =>
    planGroupMove({
      rows,
      field: "initiative",
      from: "initiative:none",
      to: `initiative:${initiative}`,
      sortKeys: null,
      workspaceScope: false,
      data,
    });

  // AC 09-13
  it("links the project when a drop into an initiative group sets it", async () => {
    const h = setup();
    const issue = row();
    reactor.seed(issue);
    await act(() =>
      h.hook.result.current.apply(dropInto("other", [issue], h.data as never)),
    );
    expect(reactor.typesFor(issue.id)).toEqual(["SET_INITIATIVE"]);
    await waitFor(() => expect(h.executed).toHaveLength(1));
    expect(h.executed[0]).toMatchObject({
      documentId: "other",
      types: ["ADD_INITIATIVE_PROJECT"],
      input: expect.objectContaining({ projectId: IY.id }) as unknown,
    });
  });

  // AC 09-13
  it("links once for a bulk choice over several issues of one project, and not when the initiative lists it", async () => {
    const h = setup();
    const issues = [row(), row()];
    for (const issue of issues) reactor.seed(issue);
    await act(() =>
      h.hook.result.current.bulk(issues, {
        kind: "initiative",
        value: "other",
      }),
    );
    await waitFor(() => expect(h.executed).toHaveLength(1));
    const again = [row()];
    reactor.seed(again[0]);
    await act(() =>
      h.hook.result.current.bulk(again, {
        kind: "initiative",
        value: "linked",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.executed).toHaveLength(1);
  });

  // AC 09-15
  it("links nothing for a project whose Initiatives feature is off", async () => {
    const h = setup({ initiatives: false });
    const issue = row();
    reactor.seed(issue);
    await act(() =>
      h.hook.result.current.apply(dropInto("other", [issue], h.data as never)),
    );
    expect(reactor.typesFor(issue.id)).toEqual(["SET_INITIATIVE"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.executed).toEqual([]);
  });

  // AC 09-13
  it("links the project when the table's quick-add creates an issue in an initiative group", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ title: "Member", initiativeId: "other" })];
    const api = new FakeInitiativesApi();
    api.rows = [
      initiativeRow({ id: "other", title: "Platform", projectIds: [OPS.id] }),
    ];
    const base = fixedBase("board");
    renderView({
      index,
      around: (view) => (
        <InitiativesApiProvider api={api}>{view}</InitiativesApiProvider>
      ),
      fixed: [
        {
          id: "all",
          label: "All",
          fixedFilters: [],
          base: {
            ...base,
            layout: "table",
            display: {
              ...base.display,
              table: { ...base.display.table, group: "initiative" },
            },
          },
        },
      ],
    });
    const input = await screen.findByLabelText(t("views.table.quickAdd"));
    fireEvent.change(input, { target: { value: "Into the initiative" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() =>
      expect(reactor.typesFor("other")).toEqual(["ADD_INITIATIVE_PROJECT"]),
    );
    const init = reactor.writes.find((w) => w.documentId === "created-1")!;
    expect(init.actions[0].input).toMatchObject({ initiativeId: "other" });
  });

  // 06 "Live refresh"
  it("keeps an overlay row in a view filtered by an initiative's status, by the status the index reports", () => {
    const filter = set({
      id: "i",
      field: "initiative",
      op: "is",
      values: ["status:ACTIVE"],
    });
    const edited = row({ initiativeId: "i1", priority: "HIGH" });
    const compose = (statuses: Record<string, string>) =>
      composeGroups({
        groups: [],
        overlays: new Map([[edited.id, { row: edited, expectHead: 9 }]]),
        group: "none",
        subGroup: "none",
        ordering: { field: "manual", direction: "asc" },
        showEmptyGroups: false,
        filterSets: [filter],
        match: matchContext(
          {
            ...workspace,
            initiatives: new Map(
              Object.entries(statuses).map(([id, status]) => [
                id,
                { title: id, status },
              ]),
            ),
          },
          WORKSPACE,
          new Date(),
        ),
        data: workspace,
        scope: { kind: "project", projectId: IY.id },
      }).flatMap((g) => g.rows.map((r) => r.id));
    expect(compose({})).toEqual([]);
    expect(compose({ i1: "ACTIVE" })).toEqual([edited.id]);
  });

  // 06 "Live refresh"
  it("reads every initiative's name and status from the initiatives index", async () => {
    const api = new FakeInitiativesApi();
    api.rows = [
      initiativeRow({ id: "i1", title: "Launch", status: "ACTIVE" }),
      initiativeRow({ id: "i2", title: "Platform", status: "PLANNED" }),
    ];
    const { result } = renderHook(() => useInitiatives("workspace-1", true), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <InitiativesApiProvider api={api}>{children}</InitiativesApiProvider>
      ),
    });
    await waitFor(() =>
      expect([...(result.current ?? [])]).toEqual([
        ["i1", { title: "Launch", status: "ACTIVE" }],
        ["i2", { title: "Platform", status: "PLANNED" }],
      ]),
    );
    api.rows = [
      initiativeRow({ id: "i1", title: "Launch", status: "COMPLETED" }),
    ];
    act(() => api.emit());
    await waitFor(() =>
      expect(result.current?.get("i1")?.status).toBe("COMPLETED"),
    );
  });
});
