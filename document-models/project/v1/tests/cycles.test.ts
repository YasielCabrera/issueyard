import { describe, expect, it } from "vitest";
import { expectNoOp, expectRejected } from "../../../shared/testing.js";
import { actions, initialized, reducer } from "./helpers.js";

const NOW = "2026-12-10T10:00:00.000Z";
const add = (
  id: string,
  startDate: string,
  endDate: string,
  extra: { name?: string; goal?: string; at?: string } = {},
) =>
  actions.addCycle({
    id,
    name: extra.name ?? id,
    goal: extra.goal,
    startDate,
    endDate,
    at: extra.at ?? NOW,
  });
const apply = (...list: ReturnType<typeof add>[]) =>
  list.reduce((d, a) => reducer(d, a), initialized());
const cyclesOf = (d: ReturnType<typeof initialized>) => d.state.global.cycles;

/** Done 2026-12-01..07, running 2026-12-08..21, next 2026-12-22..28, later 2027-01-05..11. */
const plan = () =>
  apply(
    add("done", "2026-12-01", "2026-12-07"),
    add("run", "2026-12-08", "2026-12-21"),
    add("next", "2026-12-22", "2026-12-28"),
    add("later", "2027-01-05", "2027-01-11"),
  );

describe("cycles: ADD_CYCLE", () => {
  it("adds a trimmed cycle with an empty goal read as no goal", () => {
    const d = apply(
      add("a", "2026-12-14", "2026-12-27", { name: "  Sprint 1 " }),
    );
    expect(cyclesOf(d)).toStrictEqual([
      {
        id: "a",
        name: "Sprint 1",
        goal: null,
        startDate: "2026-12-14",
        endDate: "2026-12-27",
        completedAt: null,
      },
    ]);
  });

  it("allows past dates and is a no-op for a known id", () => {
    const d = apply(add("a", "2020-01-01", "2020-01-14"));
    expectNoOp(
      reducer,
      d,
      add("a", "2026-12-14", "2026-12-27", { name: "Other" }),
    );
  });

  // AC 09-17
  it("rejects an 81-character name and accepts 80", () => {
    expectRejected(
      reducer,
      initialized(),
      add("a", "2026-12-14", "2026-12-27", { name: "n".repeat(81) }),
      "NameInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      add("a", "2026-12-14", "2026-12-27", { name: "   " }),
      "NameInvalid",
    );
    const d = apply(
      add("a", "2026-12-14", "2026-12-27", { name: "n".repeat(80) }),
    );
    expect(cyclesOf(d)[0]?.name).toHaveLength(80);
  });

  // AC 09-17
  it("rejects a 501-character goal and accepts 500", () => {
    expectRejected(
      reducer,
      initialized(),
      add("a", "2026-12-14", "2026-12-27", { goal: "g".repeat(501) }),
      "GoalTooLong",
    );
    const d = apply(
      add("a", "2026-12-14", "2026-12-27", { goal: "g".repeat(500) }),
    );
    expect(cyclesOf(d)[0]?.goal).toHaveLength(500);
  });

  it("rejects an end before the start; one day is a valid cycle", () => {
    expectRejected(
      reducer,
      initialized(),
      add("a", "2026-12-14", "2026-12-13"),
      "InvalidCycleRange",
    );
    expect(cyclesOf(apply(add("a", "2026-12-14", "2026-12-14")))).toHaveLength(
      1,
    );
  });

  // AC 09-2
  it("rejects a cycle that shares a day with another, and allows adjacent ones", () => {
    expectRejected(
      reducer,
      plan(),
      add("x", "2026-12-28", "2027-01-02"),
      "CycleOverlap",
    );
    expectRejected(
      reducer,
      plan(),
      add("x", "2026-12-01", "2027-02-01"),
      "CycleOverlap",
    );
    expect(
      cyclesOf(reducer(plan(), add("x", "2026-12-29", "2027-01-04"))),
    ).toHaveLength(5);
  });

  // AC 09-2
  it("lets a cycle start on the day an early-finished cycle was finished", () => {
    const finished = reducer(
      apply(add("a", "2026-12-08", "2026-12-21")),
      actions.finishCycle({ id: "a", at: NOW }),
    );
    const next = reducer(finished, add("b", "2026-12-10", "2026-12-23"));
    expect(cyclesOf(next).map((c) => c.id)).toStrictEqual(["a", "b"]);
    expectRejected(
      reducer,
      finished,
      add("c", "2026-12-09", "2026-12-23"),
      "CycleOverlap",
    );
  });
});

describe("cycles: UPDATE_CYCLE", () => {
  const update = (
    input: Omit<Parameters<typeof actions.updateCycle>[0], "at"> & {
      at?: string;
    },
  ) => actions.updateCycle({ at: NOW, ...input });

  it("edits name and goal in every state; an empty goal clears it", () => {
    let d = plan();
    for (const id of ["done", "run", "next"]) {
      d = reducer(d, update({ id, name: ` ${id}!`, goal: "ship it" }));
    }
    expect(cyclesOf(d).map((c) => [c.name, c.goal])).toStrictEqual([
      ["done!", "ship it"],
      ["run!", "ship it"],
      ["next!", "ship it"],
      ["later", null],
    ]);
    d = reducer(d, update({ id: "run", goal: "" }));
    expect(cyclesOf(d)[1]?.goal).toBeNull();
  });

  it("fails with CycleNotFound, NameInvalid, GoalTooLong", () => {
    expectRejected(
      reducer,
      plan(),
      update({ id: "nope", name: "x" }),
      "CycleNotFound",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", name: " " }),
      "NameInvalid",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", name: "n".repeat(81) }),
      "NameInvalid",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", goal: "g".repeat(501) }),
      "GoalTooLong",
    );
  });

  it("moves both dates of an upcoming cycle freely, even into the past", () => {
    const d = reducer(
      plan(),
      update({ id: "later", startDate: "2026-12-29", endDate: "2027-01-02" }),
    );
    expect(cyclesOf(d)[3]).toMatchObject({
      startDate: "2026-12-29",
      endDate: "2027-01-02",
    });
  });

  // AC 09-4
  it("locks the start of an active cycle and an end before today", () => {
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", startDate: "2026-12-09" }),
      "CycleDatesLocked",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", endDate: "2026-12-09" }),
      "CycleDatesLocked",
    );
    const d = reducer(plan(), update({ id: "run", endDate: "2026-12-10" }));
    expect(cyclesOf(d)[1]?.endDate).toBe("2026-12-10");
    const longer = reducer(
      plan(),
      update({ id: "run", endDate: "2026-12-21", startDate: "2026-12-08" }),
    );
    expect(cyclesOf(longer)[1]?.endDate).toBe("2026-12-21");
  });

  // AC 09-4
  it("locks both dates of a completed cycle but keeps its name and goal editable", () => {
    expectRejected(
      reducer,
      plan(),
      update({ id: "done", startDate: "2026-11-30" }),
      "CycleDatesLocked",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "done", endDate: "2026-12-06" }),
      "CycleDatesLocked",
    );
    const finished = reducer(
      plan(),
      actions.finishCycle({ id: "run", at: NOW }),
    );
    expectRejected(
      reducer,
      finished,
      update({ id: "run", endDate: "2026-12-30" }),
      "CycleDatesLocked",
    );
    const renamed = reducer(finished, update({ id: "run", name: "Renamed" }));
    expect(cyclesOf(renamed)[1]?.name).toBe("Renamed");
  });

  it("rejects an inverted range and an overlap", () => {
    expectRejected(
      reducer,
      plan(),
      update({ id: "later", startDate: "2027-01-10", endDate: "2027-01-09" }),
      "InvalidCycleRange",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "later", startDate: "2026-12-25" }),
      "CycleOverlap",
    );
    expectRejected(
      reducer,
      plan(),
      update({ id: "run", endDate: "2026-12-30" }),
      "CycleOverlap",
    );
  });
});

describe("cycles: FINISH_CYCLE, START_NEXT_CYCLE, DELETE_CYCLE", () => {
  it("finishes the active cycle at the action time and never reopens it", () => {
    const d = reducer(plan(), actions.finishCycle({ id: "run", at: NOW }));
    expect(cyclesOf(d)[1]?.completedAt).toBe(NOW);
    expectRejected(
      reducer,
      d,
      actions.finishCycle({ id: "run", at: NOW }),
      "CycleNotActive",
    );
  });

  it("fails FINISH_CYCLE on a missing, upcoming or completed cycle", () => {
    expectRejected(
      reducer,
      plan(),
      actions.finishCycle({ id: "nope", at: NOW }),
      "CycleNotFound",
    );
    expectRejected(
      reducer,
      plan(),
      actions.finishCycle({ id: "next", at: NOW }),
      "CycleNotActive",
    );
    expectRejected(
      reducer,
      plan(),
      actions.finishCycle({ id: "done", at: NOW }),
      "CycleNotActive",
    );
  });

  it("starts the earliest upcoming cycle today and keeps its end date", () => {
    const d = reducer(
      plan(),
      actions.startNextCycle({ id: "run", nextId: "next", at: NOW }),
    );
    expect(cyclesOf(d)[1]?.completedAt).toBe(NOW);
    expect(cyclesOf(d)[2]).toMatchObject({
      startDate: "2026-12-10",
      endDate: "2026-12-28",
    });
  });

  it("fails START_NEXT_CYCLE with the three declared errors", () => {
    const start = (id: string, nextId: string) =>
      actions.startNextCycle({ id, nextId, at: NOW });
    expectRejected(reducer, plan(), start("nope", "next"), "CycleNotFound");
    expectRejected(reducer, plan(), start("run", "nope"), "CycleNotFound");
    expectRejected(reducer, plan(), start("next", "later"), "CycleNotActive");
    expectRejected(reducer, plan(), start("run", "later"), "NotNextCycle");
    expectRejected(reducer, plan(), start("run", "done"), "NotNextCycle");
  });

  it("deletes a cycle in any state", () => {
    let d = plan();
    for (const id of ["done", "run", "next"])
      d = reducer(d, actions.deleteCycle({ id, at: NOW }));
    expect(cyclesOf(d).map((c) => c.id)).toStrictEqual(["later"]);
    expectRejected(
      reducer,
      d,
      actions.deleteCycle({ id: "done", at: NOW }),
      "CycleNotFound",
    );
  });
});
