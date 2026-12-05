import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import {
  ROSTERS,
  documents,
  type Docs,
} from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import { TicketIndex } from "./processor.js";
import type { DB } from "./schema.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function openIndex(docs: Docs) {
  db = createTestRelationalDb();
  const namespace = TicketIndex.getNamespace("any");
  const store = await db.createNamespace<DB>(namespace);
  const index = new TicketIndex(
    namespace,
    {},
    store,
    docs.driveId,
    docs.resolver,
  );
  await index.initAndUpgrade();
  return {
    store,
    deliver: (...entries: OperationWithContext[]) =>
      index.onOperations(entries),
  };
}

type Cycle = {
  id: string;
  name: string;
  goal: string | null;
  startDate: string;
  endDate: string;
  completedAt: string | null;
};

const cycle = (id: string, name = id): Cycle => ({
  id,
  name,
  goal: null,
  startDate: "2026-03-02",
  endDate: "2026-03-15",
  completedAt: null,
});

const day = (n: number) => `2026-03-0${n}T10:00:00.000Z`;

async function stretches(
  store: Awaited<ReturnType<typeof openIndex>>["store"],
) {
  const rows = await store
    .selectFrom("ticket_cycles")
    .select(["ticket_id", "cycle_id", "entered_at", "left_at"])
    .orderBy("entered_at")
    .execute();
  return rows.map((row) => ({
    ticket: row.ticket_id,
    cycle: row.cycle_id,
    entered: new Date(row.entered_at).toISOString(),
    left: row.left_at ? new Date(row.left_at).toISOString() : null,
  }));
}

describe("ticket-index cycles", () => {
  it("keeps one stretch per cycle a ticket was in, closed when it leaves or moves project", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const setup = [
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initProject("p2", "TW"),
      docs.initTicket("t1", "p1", { at: day(1) }),
    ];
    const setCycle = (cycleId: string | null, at: string) =>
      docs.ticketOp("t1", "SET_CYCLE", (s) => (s.cycleId = cycleId), {
        input: { cycleId },
        at,
      });
    const steps = [
      setCycle("c1", day(2)),
      setCycle("c1", day(3)),
      setCycle("c2", day(4)),
      setCycle(null, day(5)),
      setCycle("c3", day(6)),
      docs.ticketOp(
        "t1",
        "MOVE_TO_PROJECT",
        (s) => {
          s.projectId = "p2";
          s.cycleId = null;
        },
        { input: { projectId: "p2" }, at: day(7) },
      ),
    ];
    await deliver(...setup, ...steps);
    expect(await stretches(store)).toEqual([
      { ticket: "t1", cycle: "c1", entered: day(2), left: day(4) },
      { ticket: "t1", cycle: "c2", entered: day(4), left: day(5) },
      { ticket: "t1", cycle: "c3", entered: day(6), left: day(7) },
    ]);

    await deliver(...setup, ...steps);
    expect(await stretches(store)).toHaveLength(3);
  });

  it("opens a stretch for a ticket created in a cycle and drops its stretches with it", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1", { at: day(1) }),
    );
    docs.tickets.get("t1")!.cycleId = "c1";
    await deliver(
      docs.ticketOp("t1", "SET_CYCLE", () => {}, {
        input: { cycleId: "c1" },
        at: day(2),
      }),
    );
    expect(await stretches(store)).toEqual([
      { ticket: "t1", cycle: "c1", entered: day(2), left: null },
    ]);
    await deliver(docs.deleteTicket("t1"));
    expect(await stretches(store)).toEqual([]);
  });

  it("replaces a project's cycles from its state and writes a change per cycle", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const cycles = () => docs.projects.get("p1")!.cycles as Cycle[];
    await deliver(docs.initWorkspace(), docs.initProject("p1", "TL"));
    await deliver(
      docs.projectOp("p1", "ADD_CYCLE", () =>
        cycles().push(cycle("c1", "Sprint 1")),
      ),
      docs.projectOp("p1", "ADD_CYCLE", () =>
        cycles().push(cycle("c2", "Sprint 2")),
      ),
    );
    const rows = () =>
      store
        .selectFrom("cycles")
        .select(["id", "name", "start_date", "end_date", "completed_at"])
        .orderBy("id")
        .execute();
    expect(await rows()).toEqual([
      {
        id: "c1",
        name: "Sprint 1",
        start_date: "2026-03-02",
        end_date: "2026-03-15",
        completed_at: null,
      },
      {
        id: "c2",
        name: "Sprint 2",
        start_date: "2026-03-02",
        end_date: "2026-03-15",
        completed_at: null,
      },
    ]);

    await deliver(
      docs.projectOp("p1", "FINISH_CYCLE", () => {
        cycles()[0].completedAt = day(4);
      }),
      docs.projectOp("p1", "DELETE_CYCLE", () => cycles().pop()),
    );
    const left = await rows();
    expect(left.map((row) => row.id)).toEqual(["c1"]);
    expect(new Date(left[0].completed_at!).toISOString()).toBe(day(4));

    const changes = await store
      .selectFrom("index_changes")
      .select("entity_id")
      .where("kind", "=", "cycle")
      .orderBy("seq")
      .execute();
    expect(changes.map((row) => row.entity_id)).toEqual([
      "c1",
      "c2",
      "c1",
      "c2",
    ]);
  });
});

type InitiativeDraft = {
  title: string;
  status: string;
  ownerAddress: string | null;
  priority: string;
  startDate: string | null;
  targetDate: string | null;
  projectIds: string[];
  createdAt: string;
};

function initiativeOp(
  state: InitiativeDraft,
  type: string,
  options: { index?: number } = {},
) {
  return fixture({
    documentId: "i1",
    documentType: "ticket-landia/initiative",
    type,
    index: options.index,
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: structuredClone(state),
    scopes: {
      auth: {
        grants: initiativePolicy(ROSTERS, BOT_ADDRESS).grants,
        creator: null,
      },
    },
  });
}

describe("ticket-index initiatives", () => {
  const draft = (): InitiativeDraft => ({
    title: "Ship planning",
    status: "PLANNED",
    ownerAddress: ALICE,
    priority: "HIGH",
    startDate: "2026-03-01",
    targetDate: "2026-06-30",
    projectIds: ["p1"],
    createdAt: day(1),
  });

  it("follows an initiative document: its row, its projects, its changes and its deletion", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initWorkspace());
    const state = draft();
    const init = initiativeOp(state, "INIT_INITIATIVE", { index: 1000 });
    await deliver(init);
    const row = () =>
      store
        .selectFrom("initiatives")
        .select([
          "workspace_id",
          "drive_id",
          "title",
          "status",
          "owner",
          "target_date",
        ])
        .executeTakeFirst();
    expect(await row()).toEqual({
      workspace_id: "w1",
      drive_id: "drive-w1",
      title: "Ship planning",
      status: "PLANNED",
      owner: ALICE,
      target_date: "2026-06-30",
    });

    state.status = "ACTIVE";
    state.projectIds = ["p1", "p2"];
    await deliver(
      initiativeOp(state, "SET_INITIATIVE_STATUS", { index: 1001 }),
    );
    state.projectIds = ["p2"];
    await deliver(
      initiativeOp(state, "REMOVE_INITIATIVE_PROJECT", { index: 1002 }),
    );
    const projects = () =>
      store
        .selectFrom("initiative_projects")
        .select("project_id")
        .orderBy("project_id")
        .execute();
    expect((await projects()).map((p) => p.project_id)).toEqual(["p2"]);
    expect((await row())?.status).toBe("ACTIVE");

    await deliver(init);
    expect((await row())?.status).toBe("ACTIVE");
    expect((await projects()).map((p) => p.project_id)).toEqual(["p2"]);

    const changes = await store
      .selectFrom("index_changes")
      .select("entity_id")
      .where("kind", "=", "initiative")
      .execute();
    expect(changes).toHaveLength(3);

    await deliver(
      fixture({
        documentId: "i1",
        documentType: "ticket-landia/initiative",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "i1" },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
      }),
    );
    expect(await row()).toBeUndefined();
    expect(await projects()).toEqual([]);
  });
});
