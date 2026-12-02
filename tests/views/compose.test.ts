import {
  composeGroups,
  settleOverlays,
  type LoadedGroup,
  type OverlayRow,
} from "../../ui/screens/views/model/compose.js";
import type { MatchContext } from "../../ui/screens/views/model/filters.js";
import {
  collapsedByDefault,
  isCollapsed,
} from "../../ui/screens/views/model/groups.js";
import { row, TL, workspace } from "./fixture.js";

const scope = { kind: "project", projectId: TL.id } as const;
const match: MatchContext = {
  scope: "project",
  viewer: undefined,
  today: "2026-12-02",
  statusMergeKey: () => undefined,
  labelNameKey: () => undefined,
};
const group = (
  key: string,
  rows: LoadedGroup["rows"],
  count = rows.length,
): LoadedGroup => ({
  key,
  subKey: null,
  count,
  estimateSum: null,
  rows: [...rows],
  endCursor: null,
  hasMore: count > rows.length,
});
const compose = (
  groups: LoadedGroup[],
  overlays: Map<string, OverlayRow>,
  filterSets = [],
) =>
  composeGroups({
    groups,
    overlays,
    group: "status",
    subGroup: "none",
    ordering: { field: "manual", direction: "asc" },
    showEmptyGroups: false,
    filterSets,
    match,
    data: workspace,
    scope,
  });

describe("the local overlay", () => {
  const todo = row({ sortKey: "a0" });
  const other = row({ sortKey: "a1" });
  const server = [
    group("status:tl-todo", [todo, other]),
    group("status:tl-done", [], 0),
  ];

  // AC 06-13
  it("moves a changed card at once and keeps it there when the index catches up", () => {
    const moved = {
      ...todo,
      statusId: "tl-done",
      statusCategory: "COMPLETED" as const,
    };
    const overlays = new Map([
      [todo.id, { row: moved, expectHead: todo.headOperationIndex + 1 }],
    ]);
    const shown = compose(server, overlays);
    expect(shown.map((g) => [g.key, g.count, g.rows.map((r) => r.id)])).toEqual(
      [
        ["status:tl-todo", 1, [other.id]],
        ["status:tl-done", 1, [todo.id]],
      ],
    );
    const stale = settleOverlays(overlays, [todo]);
    expect(stale.size).toBe(1);
    const caughtUp = {
      ...moved,
      headOperationIndex: todo.headOperationIndex + 1,
    };
    const settled = settleOverlays(overlays, [caughtUp]);
    expect(settled.size).toBe(0);
    const fresh = [
      group("status:tl-todo", [other]),
      group("status:tl-done", [caughtUp]),
    ];
    expect(compose(fresh, settled).map((g) => g.rows.map((r) => r.id))).toEqual(
      [[other.id], [todo.id]],
    );
  });

  // AC 06-34
  it("shows a ticket created in this session before its index row exists and counts it", () => {
    const created = row({
      key: null,
      number: null,
      headOperationIndex: -1,
      sortKey: "Zz",
    });
    const overlays = new Map([[created.id, { row: created, expectHead: 0 }]]);
    const shown = compose(server, overlays);
    expect(shown[0]!.count).toBe(3);
    expect(shown[0]!.rows[0]!.id).toBe(created.id);
    expect(compose(server, new Map())[0]!.count).toBe(2);
  });

  it("drops an overlay row that no longer matches the filters", () => {
    const high = { ...todo, priority: "HIGH" as const };
    const onlyLow = {
      version: 1,
      match: "all",
      conditions: [{ id: "p", field: "priority", op: "is", values: ["LOW"] }],
    } as never;
    const shown = compose(
      server,
      new Map([[todo.id, { row: high, expectHead: 9 }]]),
      [onlyLow],
    );
    expect(shown[0]!.rows.map((r) => r.id)).toEqual([other.id]);
  });
});

describe("collapsed groups", () => {
  // AC 06-31
  it("keeps an expanded default-collapsed group expanded, and follows the default with no entry", () => {
    const canceled = "status:tl-canceled";
    expect(
      isCollapsed(
        {},
        canceled,
        collapsedByDefault(canceled, "status", workspace, scope, false),
      ),
    ).toBe(true);
    expect(isCollapsed({ [canceled]: false }, canceled, true)).toBe(false);
    const changed = {
      ...workspace,
      projects: workspace.projects.map((p) =>
        p.id === TL.id
          ? {
              ...p,
              statuses: p.statuses.map((s) =>
                s.id === "tl-canceled"
                  ? { ...s, collapsedByDefault: false }
                  : s,
              ),
            }
          : p,
      ),
    };
    expect(
      isCollapsed(
        {},
        canceled,
        collapsedByDefault(canceled, "status", changed, scope, false),
      ),
    ).toBe(false);
    expect(
      collapsedByDefault("status:tl-done", "status", workspace, scope, true),
    ).toBe(true);
  });
});
