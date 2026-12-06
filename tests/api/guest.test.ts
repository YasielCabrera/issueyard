/** @module-tag slow */
// 04 "Roles as rosters", the guest class: a guest's own client signs a
// comment, a reaction and a watch of itself, and the Switchboard stores them;
// the title, a new ticket's init and an attachment are refused by the policy
// the ticket carries, while a member's client does the same changes. On a
// plan a guest comments, replies and deletes its own comment, and the edit,
// the review status, a resolve and a reopen are refused.
import { generateId, type Action } from "document-model";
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
import { Ticket } from "../../document-models/ticket/index.js";
import {
  callChecked,
  errorOf,
  pairAgent,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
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

type TicketState = {
  title: string;
  comments: { id: string; body: string; reactions: { address: string }[] }[];
  watchers: { address: string; subscribed: boolean }[];
  attachments: unknown[];
};

let tracker: Tracker;
let alice: TestIdentity;
let gina: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let ticketId: string;
const peers: ClientPeer[] = [];
const agents: PairedAgent[] = [];
let restoreRenown: () => void;
const at = () => new Date().toISOString();

const stored = async () =>
  (
    (await tracker.switchboard.client.read.get(ticketId)).state as unknown as {
      global: TicketState;
    }
  ).global;

/** A client of `identity` with the drive attached and the ticket pulled. */
async function clientOf(
  identity: TestIdentity,
  name: string,
  waitFor: string = ticketId,
) {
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
      PlanV1,
      ProjectV1,
      TicketV1,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  const pull = () => peer.syncManager.triggerPull(remote);
  await until(
    async () => {
      pull();
      return peer.client.read.get(waitFor).catch(() => null);
    },
    Boolean,
    30_000,
  );
  return { peer, pull };
}

/** Reads the stored state until `done`, nudging the client's sync each time. */
const landing = <T>(
  client: { pull: () => void },
  read: () => Promise<T>,
  done: (value: T) => boolean,
) =>
  until(
    async () => {
      client.pull();
      return read();
    },
    done,
    30_000,
  );

const run = async (peer: ClientPeer, actions: Action[], id = ticketId) => {
  const job = await peer.client.write.execute(id, "main", actions);
  await job.readable;
};

beforeAll(async () => {
  tracker = await startTracker();
  restoreRenown = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  gina = await tracker.identity("gina");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "guests");
  const projectId = await tracker.createProject(alice, workspace, "GU");
  ticketId = await tracker.createTicket(workspace, projectId, "Shared ticket");
  await tracker.addMember(workspace, gina, "guests");
  await tracker.addMember(workspace, bob, "members");
}, 240_000);

afterAll(async () => {
  for (const agent of agents) agent.dispose();
  for (const peer of peers) await peer.stop();
  restoreRenown?.();
  await tracker?.stop();
});

describe("a guest's own client", () => {
  // AC 04-8
  it("has a comment, a reaction and a watch of itself stored, and is denied the title, an init and an attachment", async () => {
    const client = await clientOf(gina, "gina");
    const guest = client.peer;
    const address = gina.address.toLowerCase();
    await run(guest, [
      Ticket.actions.addComment({
        id: "c1",
        body: "Looks right to me",
        parentId: null,
        internal: false,
        at: at(),
      }),
    ]);
    await run(guest, [
      Ticket.actions.addReaction({ id: "c1", emoji: "👍", at: at() }),
      Ticket.actions.watch({ address, at: at() }),
    ]);
    const landed = await landing(
      client,
      stored,
      (state) =>
        state.comments[0]?.reactions.length === 1 && state.watchers.length > 0,
    );
    expect(landed.comments.map((c) => c.body)).toEqual(["Looks right to me"]);
    expect(landed.comments[0].reactions[0].address.toLowerCase()).toBe(address);
    expect(landed.watchers.map((w) => w.address.toLowerCase())).toContain(
      address,
    );

    const denied = {
      SET_TITLE: Ticket.actions.setTitle({ title: "Renamed", at: at() }),
      INIT_TICKET: Ticket.actions.initTicket({
        projectId: "p",
        title: "Again",
        description: "",
        revisionId: "r1",
        statusId: "s",
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        at: at(),
      } as never),
      ADD_ATTACHMENT: Ticket.actions.addAttachment({
        id: "att-1",
        ref: `attachment://v1:${"a".repeat(64)}` as never,
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 12,
        at: at(),
      }),
    };
    for (const [type, action] of Object.entries(denied)) {
      const job = await guest.client.write.execute(ticketId, "main", [action]);
      await expect(job.readable, type).rejects.toThrow(/Authorization denied/);
    }
    const after = await stored();
    expect(after.title).toBe("Shared ticket");
    expect(after.attachments).toEqual([]);
  }, 90_000);

  it("is let through the same operations that a member's client signs", async () => {
    const client = await clientOf(bob, "bob");
    await run(client.peer, [
      Ticket.actions.setTitle({ title: "Renamed", at: at() }),
    ]);
    const renamed = await landing(
      client,
      stored,
      (state) => state.title === "Renamed",
    );
    expect(renamed.title).toBe("Renamed");
  }, 60_000);
});

type PlanState = {
  body: string;
  reviewStatus: string;
  comments: {
    id: string;
    deletedAt: string | null;
    resolvedAt: string | null;
  }[];
};

describe("a guest's own client on a plan", () => {
  // AC 07-19
  it("comments, replies and deletes its own comment, and is denied the edit, the review status, a resolve and a reopen", async () => {
    const bot = tracker.switchboard.client;
    const policy = planPolicy(workspace.rosters, workspace.botAddress);
    const draft = await bot.read.newDocument("ticket-landia/plan", {
      initialState: { auth: policy },
    });
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await bot.write.drives.addFile(workspace.driveId, draft);
    await added.readable;
    const planId = added.documentId;
    const init = await bot.write.execute(planId, "main", [
      Plan.actions.initPlan({
        ticketId,
        title: "Rollout",
        body: "Rollout body",
        revisionId: generateId(),
        at: at(),
      }),
    ]);
    await init.readable;
    await run(
      { client: bot } as ClientPeer,
      [
        Plan.actions.addPlanComment({
          id: "m1",
          body: "A member's thread",
          at: at(),
        }),
      ],
      planId,
    );

    const client = await clientOf(gina, "gina-plan", planId);
    const guest = client.peer;
    const readPlan = async () =>
      (
        (await bot.read.get(planId)).state as unknown as {
          global: PlanState;
        }
      ).global;
    await run(
      guest,
      [
        Plan.actions.addPlanComment({
          id: "g1",
          body: "My question",
          at: at(),
        }),
      ],
      planId,
    );
    await run(
      guest,
      [
        Plan.actions.addPlanComment({
          id: "g2",
          parentId: "m1",
          body: "A reply",
          at: at(),
        }),
      ],
      planId,
    );
    await landing(client, readPlan, (state) => state.comments.length === 3);
    await run(
      guest,
      [Plan.actions.deletePlanComment({ id: "g1", at: at() })],
      planId,
    );
    const landed = await landing(
      client,
      readPlan,
      (state) => state.comments.find((c) => c.id === "g1")?.deletedAt != null,
    );
    expect(landed.comments.map((c) => c.id)).toEqual(["m1", "g1", "g2"]);

    const before = await readPlan();
    const expected = {
      expectedRevision: (
        (await bot.read.get(planId)).state as unknown as {
          global: { revision: number; revisionId: string };
        }
      ).global.revision,
      expectedRevisionId: (
        (await bot.read.get(planId)).state as unknown as {
          global: { revisionId: string };
        }
      ).global.revisionId,
    };
    const denied = {
      "the edit": Plan.actions.updatePlan({
        ...expected,
        body: "Rewritten",
        revisionId: generateId(),
        at: at(),
      }),
      "the review status": Plan.actions.updatePlan({
        ...expected,
        reviewStatus: "READY",
        at: at(),
      }),
      "a resolve": Plan.actions.updatePlan({
        ...expected,
        resolveCommentIds: ["m1"],
        at: at(),
      }),
      "a reopen": Plan.actions.reopenPlanComment({ id: "m1", at: at() }),
    };
    for (const [name, action] of Object.entries(denied)) {
      const job = await guest.client.write.execute(planId, "main", [action]);
      await expect(job.readable, name).rejects.toThrow(/Authorization denied/);
    }
    const after = await readPlan();
    expect(after.body).toBe(before.body);
    expect(after.reviewStatus).toBe("DRAFT");
    expect(after.comments.find((c) => c.id === "m1")?.resolvedAt).toBeNull();
  }, 240_000);
});

describe("a guest's agent", () => {
  // AC 10-6
  it("can comment, and every write beyond a comment returns denied: role", async () => {
    // Pairing needs a member; the person is demoted to guest afterwards.
    const dora = await tracker.identity("dora");
    await tracker.addMember(workspace, dora, "members");
    const agent = await pairAgent(tracker, workspace, dora, {
      label: "Claude Code on guest-laptop",
    });
    agents.push(agent);
    const group = await tracker.switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const demote = await tracker.switchboard.client.write.execute(
      workspace.rosters.members,
      "main",
      [
        (
          group.actions as Record<string, (input: object) => Action>
        ).removeMember({ address: dora.address.toLowerCase() }),
      ],
    );
    await demote.readable;
    await tracker.addMember(workspace, dora, "guests");
    expect(
      structured<{ id: string }>(
        await callChecked(agent, "tl_ticket_get", { ticket: ticketId }),
      ).id,
    ).toBe(ticketId);

    await callChecked(agent, "tl_comment_add", {
      ticket: ticketId,
      body: "From a guest's agent",
      internal: true,
    });
    const comments = (await stored()).comments.map((c) => c.body);
    expect(comments).toContain("From a guest's agent");

    const refusals = [
      ["tl_ticket_update", { ticket: ticketId, title: "Renamed by agent" }],
      ["tl_ticket_create", { title: "New by agent", project: "GU" }],
      ["tl_ticket_move", { ticket: ticketId, project: "GU" }],
      ["tl_plan_create", { ticket: ticketId, title: "A plan by agent" }],
    ] as const;
    for (const [tool, args] of refusals)
      expect(
        errorOf(await callChecked(agent, tool, { ...args })),
        tool,
      ).toMatchObject({
        code: "denied",
        details: { reason: "role" },
      });
    expect((await stored()).title).not.toBe("Renamed by agent");
  }, 90_000);
});
