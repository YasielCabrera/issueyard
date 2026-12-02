import {
  cellId,
  type LoadedGroup,
} from "../../ui/screens/views/model/compose.js";
import { planBoardDrop } from "../../ui/screens/views/model/drop.js";
import {
  describeGroup,
  groupKeysOf,
  statusesInScope,
} from "../../ui/screens/views/model/groups.js";
import { OPS, row, workspace } from "./fixture.js";

const group = (
  key: string,
  rows: LoadedGroup["rows"],
  subKey: string | null = null,
): LoadedGroup => ({
  key,
  subKey,
  count: rows.length,
  estimateSum: null,
  rows: [...rows],
  endCursor: null,
  hasMore: false,
});
const manual = {
  group: "status",
  subGroup: "none",
  ordering: { field: "manual", direction: "asc" },
} as const;
const byPriority = {
  ...manual,
  ordering: { field: "priority", direction: "asc" },
} as const;
const types = (actions: { type: string }[]) => actions.map((a) => a.type);

describe("dropping cards on the board", () => {
  const a = row({ sortKey: "a0" });
  const b = row({ sortKey: "a1" });
  const c = row({ sortKey: "a2" });
  const done = row({
    statusId: "tl-done",
    statusCategory: "COMPLETED",
    sortKey: "a0",
  });
  const groups = [
    group("status:tl-todo", [a, b, c]),
    group("status:tl-done", [done]),
  ];
  const plan = (
    moving: (typeof a)[],
    cell: string,
    before: string | undefined,
    display: typeof manual | typeof byPriority,
  ) =>
    planBoardDrop({
      moving,
      target: { cell, before },
      groups,
      display,
      workspaceScope: false,
      data: workspace,
    });

  // AC 06-14
  it("reorders within a column only in manual ordering, and moves across columns in any ordering", () => {
    const reorder = plan([c], "status:tl-todo", a.id, manual)!;
    expect(types(reorder.edits[0]!.actions)).toEqual(["SET_SORT_KEY"]);
    expect(reorder.edits[0]!.patch.sortKey! < a.sortKey).toBe(true);
    expect(plan([c], "status:tl-todo", a.id, byPriority)).toBeNull();
    const across = plan([a], "status:tl-done", undefined, byPriority)!;
    expect(types(across.edits[0]!.actions)).toEqual(["SET_STATUS"]);
    expect(across.edits[0]!.actions[0]!.input).toMatchObject({
      statusId: "tl-done",
      sortKey: a.sortKey,
    });
  });

  // AC 06-15
  it("moves three selected cards to Done with ordered keys in one undo unit", () => {
    const moved = plan([a, b, c], "status:tl-done", done.id, manual)!;
    expect(moved.edits).toHaveLength(3);
    const keys = moved.edits.map(
      (e) => (e.actions[0]!.input as { sortKey: string }).sortKey,
    );
    expect(
      moved.edits.every((e) => types(e.actions).join() === "SET_STATUS"),
    ).toBe(true);
    expect([...keys].sort()).toEqual(keys);
    expect(keys.at(-1)! < done.sortKey).toBe(true);
    expect(moved.edits.map((e) => e.undo[0]!.input)).toEqual(
      [a, b, c].map((r) =>
        expect.objectContaining({ statusId: "tl-todo", sortKey: r.sortKey }),
      ),
    );
  });

  // AC 06-36
  it("dispatches both fields' operations when a drop changes lane and column, and undoes both", () => {
    const lanes = { ...manual, subGroup: "priority" } as const;
    const high = row({ priority: "HIGH" });
    const cells = [
      group("status:tl-todo", [high], "priority:HIGH"),
      group("status:tl-done", [], "priority:LOW"),
    ];
    const moved = planBoardDrop({
      moving: [high],
      target: { cell: cellId("status:tl-done", "priority:LOW") },
      groups: cells,
      display: lanes,
      workspaceScope: false,
      data: workspace,
    })!;
    expect(moved.edits).toHaveLength(1);
    expect(types(moved.edits[0]!.actions)).toEqual([
      "SET_STATUS",
      "SET_PRIORITY",
    ]);
    expect(types(moved.edits[0]!.undo)).toEqual(["SET_PRIORITY", "SET_STATUS"]);
    expect(moved.edits[0]!.undo[0]!.input).toMatchObject({ priority: "HIGH" });
  });
});

describe("workspace scope", () => {
  // AC 06-3
  it("merges In Review of two projects into one column and refuses a project without it", () => {
    const scope = { kind: "workspace" } as const;
    const review = statusesInScope(workspace, scope).filter(
      (s) => s.status.name === "In Review",
    );
    expect(review.map((s) => s.value)).toEqual(["STARTED:in review"]);
    const tl = row({ statusId: "tl-progress", statusCategory: "STARTED" });
    const ops = row({
      projectId: OPS.id,
      statusId: "ops-progress",
      statusCategory: "STARTED",
    });
    expect(groupKeysOf(tl, "status", workspace, scope)).toEqual(
      groupKeysOf(ops, "status", workspace, scope),
    );
    expect(
      describeGroup("status:STARTED:in review", "status", workspace, scope)
        .label,
    ).toBe("In Review");
    const groups = [
      group("status:STARTED:in progress", [tl, ops]),
      group("status:STARTED:in review", []),
    ];
    const moved = planBoardDrop({
      moving: [tl, ops],
      target: { cell: "status:STARTED:in review" },
      groups,
      display: byPriority,
      workspaceScope: true,
      data: workspace,
    })!;
    expect(moved.edits.map((e) => e.actions[0]!.input)).toEqual([
      expect.objectContaining({ statusId: "tl-review" }),
    ]);
    expect(moved.skipped).toEqual([
      {
        row: ops,
        reason: {
          kind: "missingStatus",
          project: OPS.key,
          status: "In Review",
        },
      },
    ]);
  });
});
