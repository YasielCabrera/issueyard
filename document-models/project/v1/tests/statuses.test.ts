import { describe, expect, it } from "vitest";
import { AT, LATER, expectRejected } from "../../../shared/testing.js";
import { actions, initialized, reducer } from "./helpers.js";

const at = AT;
const statusOf = (document: ReturnType<typeof initialized>, id: string) =>
  document.state.global.statuses.find((s) => s.id === id);
const byCategory = (document: ReturnType<typeof initialized>, c: string) =>
  document.state.global.statuses
    .filter((s) => s.category === c)
    .map((s) => s.id);
const add = (id: string, name: string, category = "STARTED" as const) =>
  actions.addStatus({ id, name, category, color: "#123456", at });
const withQa = () => reducer(initialized(), add("status-QA", " QA "));

describe("ADD_STATUS", () => {
  it("adds a status at the end of its category, not default", () => {
    const document = withQa();
    expect(statusOf(document, "status-QA")).toStrictEqual({
      id: "status-QA",
      name: "QA",
      category: "STARTED",
      color: "#123456",
      isDefault: false,
      closeReason: null,
      collapsedByDefault: false,
    });
    expect(byCategory(document, "STARTED")).toStrictEqual([
      "status-In Progress",
      "status-In Review",
      "status-QA",
    ]);
  });

  // AC 03-2
  it.each([
    ["StatusNameInvalid", add("s", " ")],
    ["StatusNameInvalid", add("s", "x".repeat(65))],
    ["StatusNameTaken", add("s", "in progress")],
    [
      "ColorInvalid",
      actions.addStatus({
        id: "s",
        name: "New",
        category: "STARTED",
        color: "#12345g",
        at,
      }),
    ],
  ] as const)("fails with %s", (name, action) => {
    expectRejected(reducer, initialized(), action, name);
  });
});

describe("UPDATE_STATUS", () => {
  const update = (
    input: Omit<Parameters<typeof actions.updateStatus>[0], "at">,
  ) => actions.updateStatus({ ...input, at });

  it("renames, recolors and collapses a status", () => {
    const document = reducer(
      initialized(),
      update({
        id: "status-Todo",
        name: " Planned ",
        color: "#000000",
        collapsedByDefault: true,
      }),
    );
    expect(statusOf(document, "status-Todo")).toMatchObject({
      name: "Planned",
      color: "#000000",
      collapsedByDefault: true,
    });
  });

  it("allows a status to keep its own name with different case", () => {
    const document = reducer(
      initialized(),
      update({ id: "status-Todo", name: "TODO" }),
    );
    expect(statusOf(document, "status-Todo")!.name).toBe("TODO");
  });

  it("moves the default within the category and ignores isDefault false", () => {
    let document = reducer(
      initialized(),
      update({ id: "status-In Review", isDefault: true }),
    );
    expect(statusOf(document, "status-In Review")!.isDefault).toBe(true);
    expect(statusOf(document, "status-In Progress")!.isDefault).toBe(false);
    expect(statusOf(document, "status-Done")!.isDefault).toBe(true);
    document = reducer(
      document,
      update({ id: "status-In Review", isDefault: false }),
    );
    expect(statusOf(document, "status-In Review")!.isDefault).toBe(true);
  });

  it("changes the category of a status that is neither default nor last, and clears its close reason", () => {
    let document = reducer(
      withQa(),
      update({
        id: "status-QA",
        category: "CANCELED",
        closeReason: "DUPLICATE",
      }),
    );
    expect(statusOf(document, "status-QA")).toMatchObject({
      category: "CANCELED",
      closeReason: "DUPLICATE",
      isDefault: false,
    });
    document = reducer(
      document,
      update({ id: "status-QA", category: "STARTED", isDefault: true }),
    );
    expect(statusOf(document, "status-QA")).toMatchObject({
      category: "STARTED",
      closeReason: null,
      isDefault: true,
    });
    expect(statusOf(document, "status-In Progress")!.isDefault).toBe(false);
  });

  it("sets and clears the close reason of a canceled status", () => {
    let document = reducer(
      initialized(),
      update({ id: "status-Canceled", closeReason: "DUPLICATE" }),
    );
    expect(statusOf(document, "status-Canceled")!.closeReason).toBe(
      "DUPLICATE",
    );
    document = reducer(
      document,
      update({ id: "status-Canceled", closeReason: null }),
    );
    expect(statusOf(document, "status-Canceled")!.closeReason).toBeNull();
  });

  // AC 03-2
  it.each([
    ["StatusNotFound", { id: "missing", name: "x" }],
    ["StatusNameInvalid", { id: "status-Todo", name: "" }],
    ["StatusNameTaken", { id: "status-Todo", name: "done" }],
    ["ColorInvalid", { id: "status-Todo", color: "blue" }],
    ["CategoryChangeRefused", { id: "status-Todo", category: "STARTED" }],
    ["CloseReasonNotAllowed", { id: "status-Done", closeReason: "DUPLICATE" }],
  ] as const)("fails with %s", (name, input) => {
    expectRejected(reducer, withQa(), update(input), name);
  });

  it("refuses moving the last status of a category", () => {
    const document = reducer(
      initialized(),
      update({ id: "status-In Progress", isDefault: false }),
    );
    expectRejected(
      reducer,
      document,
      update({ id: "status-Backlog", category: "UNSTARTED" }),
      "CategoryChangeRefused",
    );
  });
});

describe("REORDER_STATUSES", () => {
  const reorder = (ids: string[]) =>
    actions.reorderStatuses({ category: "STARTED", ids, at });

  it("reorders the statuses of one category in place", () => {
    const before = withQa();
    const document = reducer(
      before,
      reorder(["status-QA", "status-In Progress", "status-In Review"]),
    );
    expect(byCategory(document, "STARTED")).toStrictEqual([
      "status-QA",
      "status-In Progress",
      "status-In Review",
    ]);
    expect(document.state.global.statuses.map((s) => s.category)).toStrictEqual(
      before.state.global.statuses.map((s) => s.category),
    );
  });

  // AC 03-2
  it("fails with StatusNotFound and ReorderIncomplete", () => {
    expectRejected(
      reducer,
      withQa(),
      reorder(["status-QA", "status-Todo", "status-In Review"]),
      "StatusNotFound",
    );
    expectRejected(
      reducer,
      withQa(),
      reorder(["status-QA", "status-In Review"]),
      "ReorderIncomplete",
    );
    expectRejected(
      reducer,
      withQa(),
      reorder(["status-QA", "status-QA", "status-In Review"]),
      "ReorderIncomplete",
    );
  });
});

describe("DELETE_STATUS", () => {
  const remove = (id: string, reassignTo: string, when = at) =>
    actions.deleteStatus({ id, reassignTo, at: when });

  it("records the replacement and repoints every reference to the deleted status", () => {
    let document = reducer(
      withQa(),
      actions.setAutomation({
        automation: {
          agentStartedStatusId: "status-In Progress",
          prOpenedStatusId: "status-QA",
          prMergedStatusId: "status-Done",
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: false,
        },
        at,
      }),
    );
    document = reducer(document, remove("status-QA", "status-In Review"));
    document = reducer(
      document,
      remove("status-In Review", "status-In Progress", LATER),
    );
    expect(byCategory(document, "STARTED")).toStrictEqual([
      "status-In Progress",
    ]);
    expect(document.state.global.automation).toMatchObject({
      agentStartedStatusId: "status-In Progress",
      prOpenedStatusId: "status-In Progress",
      prMergedStatusId: "status-Done",
    });
    expect(document.state.global.deletedStatuses).toStrictEqual([
      { id: "status-QA", reassignTo: "status-In Progress", deletedAt: AT },
      {
        id: "status-In Review",
        reassignTo: "status-In Progress",
        deletedAt: LATER,
      },
    ]);
  });

  it("repoints the intake status of a bound repository", () => {
    // Repositories arrive with M3; seed one to check the repointing now.
    const document = withQa();
    document.state.global.repositories.push({
      id: "repo-1",
      host: "github.com",
      owner: "acme",
      name: "api",
      githubRepoId: 1,
      connectionId: "connection-1",
      syncMode: "TWO_WAY",
      intakeStatusId: "status-QA",
      importClosedSince: null,
      isDefault: true,
      publishNewTickets: false,
    });
    const after = reducer(document, remove("status-QA", "status-In Review"));
    expect(after.state.global.repositories[0].intakeStatusId).toBe(
      "status-In Review",
    );
  });

  it("makes the replacement the default when the default is deleted", () => {
    const document = reducer(
      withQa(),
      remove("status-In Progress", "status-QA"),
    );
    expect(statusOf(document, "status-QA")!.isDefault).toBe(true);
    expect(document.state.global.automation.agentStartedStatusId).toBe(
      "status-QA",
    );
  });

  // AC 03-2
  it("fails with StatusNotFound, LastStatus and ReassignCategoryMismatch", () => {
    expectRejected(
      reducer,
      withQa(),
      remove("missing", "status-QA"),
      "StatusNotFound",
    );
    expectRejected(
      reducer,
      withQa(),
      remove("status-QA", "missing"),
      "StatusNotFound",
    );
    expectRejected(
      reducer,
      withQa(),
      remove("status-QA", "status-QA"),
      "StatusNotFound",
    );
    expectRejected(
      reducer,
      withQa(),
      remove("status-Todo", "status-Backlog"),
      "LastStatus",
    );
    expectRejected(
      reducer,
      withQa(),
      remove("status-QA", "status-Done"),
      "ReassignCategoryMismatch",
    );
  });
});
