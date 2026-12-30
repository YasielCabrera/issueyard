import {
  composeGroups,
  settleOverlays,
  type LoadedGroup,
  type OverlayRow,
} from "../../ui/screens/views/model/compose.js";
import {
  matchContext,
  type MatchContext,
} from "../../ui/screens/views/model/filters.js";
import { collapsedByDefault } from "../../ui/screens/views/model/groups.js";
import { group, row, IY, workspace } from "./fixture.js";

const scope = { kind: "project", projectId: IY.id } as const;
const match: MatchContext = matchContext(
  { ...workspace, viewer: undefined },
  scope,
  new Date("2026-12-02T12:00:00"),
);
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
    group("status:iy-todo", [todo, other]),
    group("status:iy-done", []),
  ];

  // AC 06-13
  it("moves a changed card at once and keeps it there when the index catches up", () => {
    const moved = {
      ...todo,
      statusId: "iy-done",
      statusCategory: "COMPLETED" as const,
    };
    const overlays = new Map([
      [todo.id, { row: moved, expectHead: todo.headOperationIndex + 1 }],
    ]);
    const shown = compose(server, overlays);
    expect(shown.map((g) => [g.key, g.count, g.rows.map((r) => r.id)])).toEqual(
      [
        ["status:iy-todo", 1, [other.id]],
        ["status:iy-done", 1, [todo.id]],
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
      group("status:iy-todo", [other]),
      group("status:iy-done", [caughtUp]),
    ];
    expect(compose(fresh, settled).map((g) => g.rows.map((r) => r.id))).toEqual(
      [[other.id], [todo.id]],
    );
  });

  // AC 06-34
  it("shows an issue created in this session before its index row exists and counts it", () => {
    const created = row({
      key: null,
      number: null,
      headOperationIndex: -1,
      sortKey: "Zz",
    });
    const overlays = new Map([[created.id, { row: created, expectHead: 0 }]]);
    const shown = compose(server, overlays);
    expect(shown[0].count).toBe(3);
    expect(shown[0].rows[0].id).toBe(created.id);
    expect(compose(server, new Map())[0].count).toBe(2);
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
    expect(shown[0].rows.map((r) => r.id)).toEqual([other.id]);
  });
});

describe("collapsed groups", () => {
  it("folds completed groups in My issues", () => {
    expect(
      collapsedByDefault("status:iy-done", "status", workspace, scope, true),
    ).toBe(true);
  });
});
