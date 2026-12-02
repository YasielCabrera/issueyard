import { describe, expect, it } from "vitest";
import {
  AT,
  BOT,
  LATER,
  expectNoOp,
  expectRejected,
  signedBy,
} from "../../../shared/testing.js";
import {
  OTHER_PROJECT,
  PROJECT,
  actions,
  apply,
  created,
  reducer,
} from "./helpers.js";

const at = AT;
const assign = (number: number, projectId = PROJECT) =>
  signedBy(actions.assignNumber({ number, projectId, at }), BOT);
const numbered = () => reducer(created(), assign(42));

describe("ASSIGN_NUMBER", () => {
  it("gives the ticket its number", () => {
    expect(numbered().state.global.number).toBe(42);
  });

  // AC 03-2
  it("refuses a second number with NumberAlreadyAssigned", () => {
    expectRejected(reducer, numbered(), assign(42), "NumberAlreadyAssigned");
  });

  // AC 03-2
  it("refuses a number for a project the ticket left with ProjectMismatch", () => {
    const moved = reducer(
      created(),
      actions.moveToProject({
        projectId: OTHER_PROJECT,
        statusId: "ops-todo",
        labelIds: [],
        at,
      }),
    );
    expectRejected(reducer, moved, assign(42), "ProjectMismatch");
  });
});

describe("RENUMBER", () => {
  const renumber = (number: number, replaces: number, projectId = PROJECT) =>
    signedBy(actions.renumber({ number, projectId, replaces, at }), BOT);

  it("moves the duplicate number into formerNumbers and sets the new one", () => {
    const document = reducer(numbered(), renumber(57, 42));
    expect(document.state.global.number).toBe(57);
    expect(document.state.global.formerNumbers).toStrictEqual([
      { projectId: PROJECT, number: 42, reason: "DUPLICATE" },
    ]);
  });

  // AC 03-2
  it("refuses a repair the ticket no longer needs with NumberMismatch", () => {
    const repaired = reducer(numbered(), renumber(57, 42));
    expectRejected(reducer, repaired, renumber(58, 42), "NumberMismatch");
  });

  // AC 03-2
  it("refuses a repair for another project with ProjectMismatch", () => {
    expectRejected(
      reducer,
      numbered(),
      renumber(57, 42, OTHER_PROJECT),
      "ProjectMismatch",
    );
  });
});

describe("plans", () => {
  const register = (planId: string, number: number) =>
    actions.registerPlan({ planId, number, at });
  const unregister = (planId: string, number: number, when = at) =>
    actions.unregisterPlan({ planId, number, at: when });

  it("registers and unregisters plans, keeping the number used", () => {
    let document = apply(
      created(),
      register("plan-1", 1),
      register("plan-2", 2),
    );
    document = reducer(document, unregister("plan-1", 1));
    expect(document.state.global.plans).toStrictEqual([
      { planId: "plan-1", number: 1, deletedAt: AT },
      { planId: "plan-2", number: 2, deletedAt: null },
    ]);
    expectNoOp(reducer, document, unregister("plan-1", 1, LATER));
    expectNoOp(reducer, document, register("plan-2", 2));
  });

  // AC 03-2
  it("fails REGISTER_PLAN with DuplicatePlanNumber", () => {
    const document = apply(created(), register("plan-1", 1));
    expectRejected(
      reducer,
      document,
      register("plan-2", 1),
      "DuplicatePlanNumber",
    );
    expectRejected(
      reducer,
      document,
      register("plan-1", 2),
      "DuplicatePlanNumber",
    );
  });

  // AC 03-2
  it("fails UNREGISTER_PLAN with PlanNotFound", () => {
    const document = apply(created(), register("plan-1", 1));
    expectRejected(reducer, document, unregister("plan-2", 1), "PlanNotFound");
    expectRejected(reducer, document, unregister("plan-1", 2), "PlanNotFound");
  });
});
