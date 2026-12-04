// Plans across two reactors: numbers from the owner's allocator, and a lost
// content edit (07 criteria 1 and 6).
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  PlanV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Plan } from "../../document-models/plan/index.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import { planRef } from "../../ui/screens/plan/model.js";
import { errorCodeOf } from "../../ui/lib/errors.js";
import { journal, matchFailures } from "../../ui/screens/ticket/journal.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

type PlanState = {
  number: number | null;
  title: string;
  body: string;
  revision: number;
  revisionId: string;
  reviewStatus: string;
};

async function machine(name: string, identity: TestIdentity) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      ProjectV1,
      TicketV1,
      PlanV1,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  return { peer, pull: () => peer.syncManager.triggerPull(remote) };
}

async function planOn(client: ClientPeer["client"], id: string) {
  const document = await client.read.get(id).catch(() => null);
  return document
    ? (document.state as unknown as { global: PlanState }).global
    : undefined;
}

async function ticketNumber(id: string) {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: { number: number | null } })
    .global.number;
}

async function makePlan(
  client: ClientPeer["client"],
  ticketId: string,
  title: string,
) {
  const policy = planPolicy(workspace.rosters, workspace.botAddress);
  const draft = await client.read.newDocument("ticket-landia/plan", {
    initialState: { auth: policy },
  });
  (draft.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(workspace.driveId, draft);
  await added.readable;
  const created = await client.write.execute(added.documentId, "main", [
    Plan.actions.initPlan({
      ticketId,
      title,
      body: `${title} body`,
      revisionId: generateId(),
      at: new Date().toISOString(),
    }),
  ]);
  await created.readable;
  return added.documentId;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "plans");
  projectId = await tracker.createProject(alice, workspace, "TL");
  await tracker.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  journal.reset();
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("plan numbers", () => {
  // AC 07-1
  it("shows a provisional ref at once, then distinct numbers, and never reuses a deleted one", async () => {
    const ticketId = await tracker.createTicket(
      workspace,
      projectId,
      "Plan me",
    );
    const number = await until(
      () => ticketNumber(ticketId),
      (value) => value !== null,
      20_000,
    );
    const first = await machine("plans-a", alice);
    const second = await machine("plans-b", bob);
    for (const { pull, peer } of [first, second])
      await until(
        async () => (pull(), peer.client.read.get(ticketId).catch(() => null)),
        (document) => document !== null,
        30_000,
      );

    first.peer.link.online = false;
    second.peer.link.online = false;
    const left = await makePlan(first.peer.client, ticketId, "Left");
    const right = await makePlan(second.peer.client, ticketId, "Right");
    expect(planRef(`TL-${number}`, null, left)).toMatch(/TL-\d+\/P·/);
    expect((await planOn(first.peer.client, left))?.number).toBeNull();
    expect((await planOn(second.peer.client, right))?.number).toBeNull();

    first.peer.link.online = true;
    second.peer.link.online = true;
    const numbers = await until(
      async () => {
        first.pull();
        second.pull();
        const states = await Promise.all(
          [left, right].map((id) => planOn(tracker.switchboard.client, id)),
        );
        return states.map((state) => state?.number ?? null);
      },
      (values) => values.every((value) => value !== null),
      30_000,
    );
    expect(new Set(numbers).size).toBe(2);

    await tracker.switchboard.client.write.deleteDocument(left);
    const third = await makePlan(
      tracker.switchboard.client,
      ticketId,
      "After delete",
    );
    const reused = await until(
      () => planOn(tracker.switchboard.client, third),
      (state) => state?.number != null,
      20_000,
    );
    expect(numbers).not.toContain(reused?.number);
    expect(reused?.number).toBe(Math.max(...(numbers as number[])) + 1);
  }, 90_000);
});

describe("a plan edit that loses the merge", () => {
  // AC 07-6
  it("keeps the earlier edit, shows the later one as lost, and Apply mine again writes a new revision", async () => {
    const ticketId = await tracker.createTicket(
      workspace,
      projectId,
      "Shared plan",
    );
    const planId = await makePlan(
      tracker.switchboard.client,
      ticketId,
      "Shared",
    );
    const ready = await until(
      () => planOn(tracker.switchboard.client, planId),
      (state) => state?.number != null,
      20_000,
    );
    const aliceMachine = await machine("edit-alice", alice);
    const bobMachine = await machine("edit-bob", bob);
    for (const { peer, pull } of [aliceMachine, bobMachine])
      await until(
        async () => (pull(), planOn(peer.client, planId)),
        (state) => state?.revisionId === ready?.revisionId,
        30_000,
      );

    const edit = (body: string) =>
      Plan.actions.updatePlan({
        expectedRevision: ready!.revision,
        expectedRevisionId: ready!.revisionId,
        revisionId: generateId(),
        body,
        at: new Date().toISOString(),
      });
    aliceMachine.peer.link.online = false;
    bobMachine.peer.link.online = false;
    const aliceEdit = edit("Alice's plan text");
    await (
      await aliceMachine.peer.client.write.execute(planId, "main", [aliceEdit])
    ).readable;
    await new Promise((resolve) => setTimeout(resolve, 30));
    const bobEdit = edit("Bob's plan text");
    journal.record(planId, [bobEdit]);
    await (
      await bobMachine.peer.client.write.execute(planId, "main", [bobEdit])
    ).readable;

    aliceMachine.peer.link.online = true;
    bobMachine.peer.link.online = true;
    await until(
      async () => {
        aliceMachine.pull();
        bobMachine.pull();
        return planOn(bobMachine.peer.client, planId);
      },
      (state) => state?.body === "Alice's plan text",
      30_000,
    );
    const history = await bobMachine.peer.client.read.getOperations(planId, {
      scopes: ["global"],
    });
    const lost = matchFailures(history.results).find(
      (failure) => failure.actionId === bobEdit.id,
    );
    expect(lost && errorCodeOf({ message: lost.code })).toBe("STALE_REVISION");
    journal.fail(bobEdit.id, "STALE_REVISION");
    expect(journal.stalePlan(planId)?.input.body).toBe("Bob's plan text");

    const current = (await planOn(bobMachine.peer.client, planId))!;
    const again = Plan.actions.updatePlan({
      expectedRevision: current.revision,
      expectedRevisionId: current.revisionId,
      revisionId: generateId(),
      body: "Bob's plan text",
      at: new Date().toISOString(),
    });
    await (
      await bobMachine.peer.client.write.execute(planId, "main", [again])
    ).readable;
    const applied = await until(
      async () => {
        bobMachine.pull();
        return planOn(tracker.switchboard.client, planId);
      },
      (state) => state?.body === "Bob's plan text",
      30_000,
    );
    expect(applied?.revision).toBe(current.revision + 1);
    expect(applied?.reviewStatus).toBe("DRAFT");
  }, 90_000);
});
