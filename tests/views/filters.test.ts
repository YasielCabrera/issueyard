import { t } from "../../ui/strings/index.js";
import {
  addCondition,
  matchesFilters,
  readFilters,
  type FilterSet,
  matchContext,
  type MatchContext,
} from "../../ui/screens/views/model/filters.js";
import { groupKeysOf } from "../../ui/screens/views/model/groups.js";
import { ALICE, BOB, IY, row, workspace } from "./fixture.js";

const context: MatchContext = matchContext(
  { ...workspace, viewer: ALICE },
  { kind: "project", projectId: IY.id },
  new Date("2026-12-02T12:00:00"),
);
const set = (conditions: unknown[], match: "all" | "any" = "all") =>
  ({ version: 1, match, conditions }) as FilterSet;

describe("reading a stored filter set", () => {
  it("drops an unknown field and counts it for the filter bar", () => {
    const { set: read, dropped } = readFilters(
      JSON.stringify({
        version: 1,
        match: "all",
        conditions: [
          { id: "c1", field: "priority", op: "is", values: ["HIGH"] },
          { id: "c2", field: "mood", op: "is", values: ["happy"] },
          { id: "c3", field: "priority", op: "before", values: ["x"] },
        ],
      }),
    );
    expect(read.conditions.map((c) => c.id)).toEqual(["c1"]);
    expect(dropped).toBe(2);
    expect(t("views.filter.unreadable", { count: 1 })).toBe(
      "1 filter couldn't be read",
    );
  });

  it("reads anything that isn't an object as the empty set", () => {
    expect(readFilters("[1]")).toEqual({
      set: { version: 1, match: "all", conditions: [] },
      dropped: 0,
    });
    expect(readFilters("{").dropped).toBe(0);
  });
});

describe("the client matcher for overlay rows", () => {
  const unassigned = row();
  const bobs = row({ assignees: [{ address: BOB }] });
  const mine = row({ assignees: [{ address: ALICE }] });

  it("keeps unassigned issues for 'Assignee is not Bob' and matches 'me or nobody'", () => {
    const notBob = set([
      { id: "a", field: "assignee", op: "is_not", values: [BOB] },
    ]);
    expect(
      [unassigned, bobs, mine].map((r) => matchesFilters(r, [notBob], context)),
    ).toEqual([true, false, true]);
    const meOrNobody = set([
      { id: "a", field: "assignee", op: "is", values: ["me", null] },
    ]);
    expect(
      [unassigned, bobs, mine].map((r) =>
        matchesFilters(r, [meOrNobody], context),
      ),
    ).toEqual([true, false, true]);
  });

  it("ignores a condition with no values, and treats any with one condition as all", () => {
    const halfBuilt = addCondition(set([]), "priority");
    expect(matchesFilters(bobs, [halfBuilt], context)).toBe(true);
    const any = set(
      [{ id: "a", field: "priority", op: "is", values: ["HIGH"] }],
      "any",
    );
    expect(matchesFilters(bobs, [any], context)).toBe(false);
  });

  it("resolves relative dates against the viewer's day and ANDs every set", () => {
    const due = row({ dueDate: "2026-12-05", priority: "HIGH" });
    const soon = set([
      { id: "d", field: "dueDate", op: "before", values: ["today+7"] },
    ]);
    const high = set([
      { id: "p", field: "priority", op: "is", values: ["HIGH"] },
    ]);
    const low = set([
      { id: "p", field: "priority", op: "is", values: ["LOW"] },
    ]);
    expect(matchesFilters(due, [soon, high], context)).toBe(true);
    expect(matchesFilters(due, [soon, low], context)).toBe(false);
  });
});

describe("an agent that went quiet", () => {
  const scope = { kind: "project", projectId: IY.id } as const;
  const minutesAgo = (n: number) =>
    new Date(Date.now() - n * 60_000).toISOString();
  const live = row({ agentId: "agent-1", agentUpdatedAt: minutesAgo(5) });
  const quiet = row({ agentId: "agent-1", agentUpdatedAt: minutesAgo(31) });
  const anyAgent = set([
    { id: "a", field: "agent", op: "is_not", values: [null] },
  ]);

  it("counts as no agent in the Agent grouping, as in the agent filter", () => {
    expect(
      [live, quiet].map((r) => matchesFilters(r, [anyAgent], context)),
    ).toEqual([true, false]);
    expect(
      [live, quiet].map((r) => groupKeysOf(r, "agent", workspace, scope)),
    ).toEqual([["agent:agent-1"], ["agent:none"]]);
  });
});
