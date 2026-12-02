import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  BOT,
  LATER,
  expectNoOp,
  expectRejected,
  lastOperation,
  signedBy,
} from "../../../shared/testing.js";
import {
  OTHER_PROJECT,
  PROJECT,
  TODO,
  actions,
  apply,
  created,
  initInput,
  reducer,
  utils,
} from "./helpers.js";

const at = AT;
const tooManyAssignees = Array.from({ length: 11 }, (_, i) => ({
  address: `0x${String(i).padStart(40, "0")}`,
}));
const tooManyLabels = Array.from({ length: 51 }, (_, i) => `label-${i}`);

describe("INIT_TICKET", () => {
  it("creates the ticket with the signer as creator and the operation time", () => {
    const document = reducer(
      utils.createDocument(),
      signedBy(
        actions.initTicket({
          ...initInput,
          title: "  Fix login redirect  ",
          description: "Steps",
          assignees: [
            { address: ALICE.toUpperCase().replace("0X", "0x") },
            { address: ALICE },
            { githubLogin: "octocat" },
          ],
          labelIds: ["bug", "bug", "ui"],
          estimate: 2.5,
          startDate: "2026-12-01",
          dueDate: "2026-12-01",
          cycleId: "cycle-1",
          initiativeId: "initiative-1",
          parentId: "ticket-parent",
          actorLabel: "api worktree",
        }),
        ALICE,
        "did:key:alice",
      ),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      projectId: PROJECT,
      number: null,
      source: "NATIVE",
      title: "Fix login redirect",
      description: "Steps",
      descriptionRevision: 1,
      descriptionRevisionId: "rev-1",
      statusId: TODO,
      sortKey: "a0",
      priority: "NONE",
      assignees: [
        { address: ALICE, githubLogin: null },
        { address: null, githubLogin: "octocat" },
      ],
      labelIds: ["bug", "ui"],
      estimate: 2.5,
      startDate: "2026-12-01",
      dueDate: "2026-12-01",
      cycleId: "cycle-1",
      initiativeId: "initiative-1",
      parentId: "ticket-parent",
      createdAt: AT,
      createdBy: {
        address: ALICE,
        appKey: "did:key:alice",
        label: "api worktree",
        githubLogin: null,
      },
    });
  });

  it("stores the createdBy and createdAt overrides it is given", () => {
    const document = reducer(
      utils.createDocument(),
      signedBy(
        actions.initTicket({
          ...initInput,
          source: "GITHUB",
          createdAt: "2020-01-01T00:00:00.000Z",
          createdBy: { appKey: "did:key:bot", githubLogin: "octocat" },
        }),
        BOT,
      ),
    );
    expect(document.state.global.createdAt).toBe("2020-01-01T00:00:00.000Z");
    expect(document.state.global.createdBy).toStrictEqual({
      address: null,
      appKey: "did:key:bot",
      label: null,
      githubLogin: "octocat",
    });
  });

  it("records an unsigned creation with no author", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initTicket(initInput),
    );
    expect(document.state.global.createdBy).toStrictEqual({
      address: null,
      appKey: null,
      label: null,
      githubLogin: null,
    });
    expect(document.state.global.estimate).toBeNull();
  });

  // AC 03-6
  it("refuses a second INIT_TICKET and changes nothing", () => {
    expectRejected(
      reducer,
      created(),
      actions.initTicket({ ...initInput, title: "Other" }),
      "AlreadyInitialized",
    );
  });

  // AC 05-31
  it.each([
    ["TitleInvalid", { title: "   " }],
    ["TitleInvalid", { title: "two\nlines" }],
    ["TitleInvalid", { title: "x".repeat(501) }],
    ["DescriptionTooLong", { description: "x".repeat(100_001) }],
    ["SortKeyInvalid", { sortKey: "a-0" }],
    ["AssigneeInvalid", { assignees: [{ address: ALICE, githubLogin: "a" }] }],
    ["AssigneeInvalid", { assignees: [{}] }],
    ["AssigneeLimit", { assignees: tooManyAssignees }],
    ["LabelLimit", { labelIds: tooManyLabels }],
    ["EstimateInvalid", { estimate: 1.005 }],
    ["DatesOutOfOrder", { startDate: "2026-12-02", dueDate: "2026-12-01" }],
    ["InvalidInput", { actorLabel: "x".repeat(81) }],
  ] as const)("fails with %s", (name, override) => {
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.initTicket({ ...initInput, ...override }),
      name,
    );
  });

  it("accepts the limits themselves", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initTicket({
        ...initInput,
        title: "x".repeat(500),
        description: "x".repeat(100_000),
        sortKey: "Z".repeat(64),
        assignees: tooManyAssignees.slice(0, 10),
        labelIds: tooManyLabels.slice(0, 50),
        estimate: 1000,
        actorLabel: "x".repeat(80),
      }),
    );
    expect(lastOperation(document).error).toBeUndefined();
  });
});

describe("field operations", () => {
  it("sets the title, trimmed", () => {
    const document = reducer(
      created(),
      actions.setTitle({ title: " New title ", at }),
    );
    expect(document.state.global.title).toBe("New title");
  });

  // AC 05-31
  it("fails SET_TITLE with TitleInvalid", () => {
    expectRejected(
      reducer,
      created(),
      actions.setTitle({ title: "", at }),
      "TitleInvalid",
    );
  });

  it("sets the description and moves the revision on", () => {
    const document = reducer(
      created(),
      actions.setDescription({
        description: "New",
        expectedRevisionId: "rev-1",
        revisionId: "rev-2",
        at,
      }),
    );
    expect(document.state.global).toMatchObject({
      description: "New",
      descriptionRevision: 2,
      descriptionRevisionId: "rev-2",
    });
  });

  // AC 05-31
  it("fails SET_DESCRIPTION with DescriptionTooLong and StaleRevision", () => {
    expectRejected(
      reducer,
      created(),
      actions.setDescription({
        description: "x".repeat(100_001),
        expectedRevisionId: "rev-1",
        revisionId: "rev-2",
        at,
      }),
      "DescriptionTooLong",
    );
    expectRejected(
      reducer,
      created(),
      actions.setDescription({
        description: "Mine",
        expectedRevisionId: "rev-0",
        revisionId: "rev-2",
        at,
      }),
      "StaleRevision",
    );
  });

  it("makes the later of two edits on one base fail with StaleRevision", () => {
    const base = created();
    const first = actions.setDescription({
      description: "Theirs",
      expectedRevisionId: "rev-1",
      revisionId: "rev-a",
      at,
    });
    const second = actions.setDescription({
      description: "Mine",
      expectedRevisionId: "rev-1",
      revisionId: "rev-b",
      at: LATER,
    });
    const document = apply(base, first, second);
    expect(lastOperation(document).errorName).toBe("StaleRevision");
    expect(document.state.global.description).toBe("Theirs");
  });

  it("sets the status with its sort key, and the sort key alone", () => {
    let document = reducer(
      created(),
      actions.setStatus({
        statusId: "status-done",
        sortKey: "Zz",
        reason: "CHILDREN_DONE",
        at,
      }),
    );
    expect(document.state.global).toMatchObject({
      statusId: "status-done",
      sortKey: "Zz",
    });
    document = reducer(document, actions.setSortKey({ sortKey: "a1", at }));
    expect(document.state.global.sortKey).toBe("a1");
  });

  // AC 05-31
  it("fails SET_STATUS and SET_SORT_KEY with SortKeyInvalid", () => {
    expectRejected(
      reducer,
      created(),
      actions.setStatus({ statusId: "s", sortKey: "", at }),
      "SortKeyInvalid",
    );
    expectRejected(
      reducer,
      created(),
      actions.setSortKey({ sortKey: "x".repeat(65), at }),
      "SortKeyInvalid",
    );
  });

  it("sets the priority, the agent, the estimate, the dates and the plan fields", () => {
    let document = apply(
      created(),
      actions.setPriority({ priority: "HIGH", at }),
      actions.setAgent({ agentId: "agent-1", note: "on it", at }),
      actions.setEstimate({ estimate: 0.5, at }),
      actions.setDates({ startDate: "2026-12-01", dueDate: null, at }),
      actions.setCycle({ cycleId: "cycle-1", at }),
      actions.setInitiative({ initiativeId: "initiative-1", at }),
      actions.setParent({ parentId: "ticket-parent", at }),
    );
    expect(document.state.global).toMatchObject({
      priority: "HIGH",
      agent: { agentId: "agent-1", since: AT, note: "on it" },
      estimate: 0.5,
      startDate: "2026-12-01",
      dueDate: null,
      cycleId: "cycle-1",
      initiativeId: "initiative-1",
      parentId: "ticket-parent",
    });
    document = apply(
      document,
      actions.setAgent({ agentId: "agent-2", at: LATER }),
      actions.setEstimate({ estimate: null, at }),
      actions.setDates({ startDate: null, dueDate: "2026-12-03", at }),
      actions.setCycle({ cycleId: null, at }),
      actions.setInitiative({ initiativeId: null, at }),
      actions.setParent({ parentId: null, reason: "LOOP", at }),
    );
    expect(document.state.global).toMatchObject({
      agent: { agentId: "agent-2", since: LATER, note: null },
      estimate: null,
      startDate: null,
      dueDate: "2026-12-03",
      cycleId: null,
      initiativeId: null,
      parentId: null,
    });
    document = reducer(document, actions.clearAgent({ at }));
    expect(document.state.global.agent).toBeNull();
  });

  // AC 05-31
  it("fails SET_ESTIMATE with EstimateInvalid and SET_DATES with DatesOutOfOrder", () => {
    for (const estimate of [-1, 1000.01, 0.125]) {
      expectRejected(
        reducer,
        created(),
        actions.setEstimate({ estimate, at }),
        "EstimateInvalid",
      );
    }
    expectRejected(
      reducer,
      created(),
      actions.setDates({ startDate: "2026-12-02", dueDate: "2026-12-01", at }),
      "DatesOutOfOrder",
    );
  });
});

describe("assignees and labels", () => {
  it("adds and removes assignees by address or GitHub login", () => {
    let document = apply(
      created(),
      actions.addAssignee({ address: ALICE, at }),
      actions.addAssignee({ githubLogin: "OctoCat", at }),
    );
    expect(document.state.global.assignees).toStrictEqual([
      { address: ALICE, githubLogin: null },
      { address: null, githubLogin: "OctoCat" },
    ]);
    document = apply(
      document,
      actions.removeAssignee({ githubLogin: "octocat", at }),
      actions.removeAssignee({
        address: `0x${ALICE.slice(2).toUpperCase()}`,
        at,
      }),
    );
    expect(document.state.global.assignees).toStrictEqual([]);
  });

  // AC 05-31
  it("treats an assignee already present, or absent on removal, as a no-op", () => {
    const document = reducer(
      created(),
      actions.addAssignee({ address: ALICE, at }),
    );
    expectNoOp(reducer, document, actions.addAssignee({ address: ALICE, at }));
    expectNoOp(reducer, document, actions.removeAssignee({ address: BOB, at }));
  });

  // AC 05-31
  it("fails with AssigneeInvalid and AssigneeLimit", () => {
    expectRejected(
      reducer,
      created(),
      actions.addAssignee({ at }),
      "AssigneeInvalid",
    );
    expectRejected(
      reducer,
      created(),
      actions.addAssignee({ address: ALICE, githubLogin: "alice", at }),
      "AssigneeInvalid",
    );
    expectRejected(
      reducer,
      created(),
      actions.removeAssignee({ githubLogin: "", at }),
      "AssigneeInvalid",
    );
    const full = apply(
      created(),
      ...tooManyAssignees
        .slice(0, 10)
        .map(({ address }) => actions.addAssignee({ address, at })),
    );
    expect(full.state.global.assignees).toHaveLength(10);
    expectRejected(
      reducer,
      full,
      actions.addAssignee({ address: tooManyAssignees[10].address, at }),
      "AssigneeLimit",
    );
  });

  it("adds and removes labels", () => {
    let document = apply(
      created(),
      actions.addLabel({ labelId: "bug", at }),
      actions.addLabel({ labelId: "ui", at }),
    );
    expect(document.state.global.labelIds).toStrictEqual(["bug", "ui"]);
    document = reducer(document, actions.removeLabel({ labelId: "bug", at }));
    expect(document.state.global.labelIds).toStrictEqual(["ui"]);
  });

  // AC 05-31
  it("treats a label already present, or absent on removal, as a no-op", () => {
    const document = reducer(
      created(),
      actions.addLabel({ labelId: "bug", at }),
    );
    expectNoOp(reducer, document, actions.addLabel({ labelId: "bug", at }));
    expectNoOp(reducer, document, actions.removeLabel({ labelId: "ui", at }));
  });

  // AC 05-31
  it("fails ADD_LABEL with LabelLimit", () => {
    const full = apply(
      created(),
      ...tooManyLabels
        .slice(0, 50)
        .map((labelId) => actions.addLabel({ labelId, at })),
    );
    expectNoOp(reducer, full, actions.addLabel({ labelId: "label-0", at }));
    expectRejected(
      reducer,
      full,
      actions.addLabel({ labelId: "label-50", at }),
      "LabelLimit",
    );
  });
});

describe("relations", () => {
  const blocks = (id: string, target = "ticket-9") =>
    actions.addRelation({ id, kind: "BLOCKS", targetTicketId: target, at });

  it("adds and removes relations", () => {
    let document = apply(
      created(),
      blocks("rel-1"),
      actions.addRelation({
        id: "rel-2",
        kind: "RELATES",
        targetTicketId: "ticket-9",
        at,
      }),
    );
    expect(document.state.global.relations).toStrictEqual([
      {
        id: "rel-1",
        kind: "BLOCKS",
        targetTicketId: "ticket-9",
        createdAt: AT,
      },
      {
        id: "rel-2",
        kind: "RELATES",
        targetTicketId: "ticket-9",
        createdAt: AT,
      },
    ]);
    document = reducer(document, actions.removeRelation({ id: "rel-1", at }));
    expect(document.state.global.relations.map((r) => r.id)).toStrictEqual([
      "rel-2",
    ]);
  });

  // AC 05-31
  it("treats a second relation of one kind and target, or an unknown id, as a no-op", () => {
    const document = reducer(created(), blocks("rel-1"));
    expectNoOp(reducer, document, blocks("rel-2"));
    expectNoOp(reducer, document, blocks("rel-1", "ticket-10"));
    expectNoOp(reducer, document, actions.removeRelation({ id: "rel-9", at }));
  });
});

describe("archive and restore", () => {
  it("archives and restores", () => {
    let document = reducer(
      created(),
      actions.archive({ reason: "AUTO_ARCHIVE", at }),
    );
    expect(document.state.global.archivedAt).toBe(AT);
    document = reducer(document, actions.restore({ at: LATER }));
    expect(document.state.global.archivedAt).toBeNull();
  });

  it("keeps accepting field operations on an archived ticket", () => {
    const document = apply(
      created(),
      actions.archive({ at }),
      actions.setPriority({ priority: "LOW", at }),
    );
    expect(document.state.global.priority).toBe("LOW");
  });

  // AC 05-31
  it("fails with AlreadyArchived and NotArchived", () => {
    expectRejected(
      reducer,
      reducer(created(), actions.archive({ at })),
      actions.archive({ at }),
      "AlreadyArchived",
    );
    expectRejected(reducer, created(), actions.restore({ at }), "NotArchived");
  });
});

describe("MOVE_TO_PROJECT", () => {
  const move = (labelIds: string[] = ["ops-bug"], parentId?: string | null) =>
    actions.moveToProject({
      projectId: OTHER_PROJECT,
      statusId: "ops-todo",
      labelIds,
      parentId,
      at,
    });

  it("moves the number into formerNumbers and clears the number and cycle", () => {
    const document = apply(
      created(),
      signedBy(
        actions.assignNumber({ number: 42, projectId: PROJECT, at }),
        BOT,
      ),
      actions.setCycle({ cycleId: "cycle-1", at }),
      actions.setInitiative({ initiativeId: "initiative-1", at }),
      actions.setParent({ parentId: "old-parent", at }),
      move(["ops-bug", "ops-bug"], "new-parent"),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      projectId: OTHER_PROJECT,
      number: null,
      formerNumbers: [{ projectId: PROJECT, number: 42, reason: "MOVED" }],
      statusId: "ops-todo",
      labelIds: ["ops-bug"],
      cycleId: null,
      initiativeId: "initiative-1",
      parentId: "new-parent",
    });
  });

  it("moves a ticket that has no number yet and clears the parent when none is given", () => {
    const document = apply(
      created(),
      actions.setParent({ parentId: "old-parent", at }),
      move(),
    );
    expect(document.state.global.formerNumbers).toStrictEqual([]);
    expect(document.state.global.parentId).toBeNull();
  });

  it("keeps every number across two moves, oldest first", () => {
    const document = apply(
      created(),
      actions.assignNumber({ number: 42, projectId: PROJECT, at }),
      move(),
      actions.assignNumber({ number: 7, projectId: OTHER_PROJECT, at }),
      actions.moveToProject({
        projectId: PROJECT,
        statusId: TODO,
        labelIds: [],
        at,
      }),
      actions.assignNumber({ number: 43, projectId: PROJECT, at }),
    );
    expect(document.state.global.number).toBe(43);
    expect(document.state.global.formerNumbers).toStrictEqual([
      { projectId: PROJECT, number: 42, reason: "MOVED" },
      { projectId: OTHER_PROJECT, number: 7, reason: "MOVED" },
    ]);
  });

  // AC 05-31
  it("fails with InvalidInput and LabelLimit", () => {
    expectRejected(
      reducer,
      created(),
      actions.moveToProject({
        projectId: PROJECT,
        statusId: TODO,
        labelIds: [],
        at,
      }),
      "InvalidInput",
    );
    expectRejected(reducer, created(), move(tooManyLabels), "LabelLimit");
  });
});
