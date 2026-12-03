// 03 "Ticket": `createdBy` and `createdAt` on INIT_TICKET are overrides for
// the bot's imports. A member who sends them gets neither: the index and
// the activity show the signer as the creator and the operation's time as
// the creation time. The member creates the ticket on their own device and
// it syncs to the owner; the activity is read from the index's store after
// the Switchboard stops, since no API field serves it before M5.
import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import { testWallet, type TestIdentity } from "../harness/renown/index.js";
import { freshDataDir } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  readOperations,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

const dataDir = freshDataDir("created-by");
let tracker: Tracker | undefined;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
let peer: ClientPeer | undefined;

const LIST = `query ($w: PHID!, $p: PHID) {
  listTickets(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id createdBy createdByKind createdAt }
  }
}`;

type Row = {
  id: string;
  createdBy: string | null;
  createdByKind: string;
  createdAt: string;
};

beforeAll(async () => {
  tracker = await startTracker({ dataDir, keepData: true });
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "authors");
  projectId = await tracker.createProject(alice, workspace, "AU");
  await tracker.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  await peer?.stop();
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("a member's INIT_TICKET with creator overrides", () => {
  // AC 03-7
  it("shows the signer and the operation time in the index and the activity", async () => {
    const owner = tracker!.switchboard.client;
    const [group, drive] = await Promise.all(
      ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
        owner.read.getDocumentModelModule(type),
      ),
    );
    peer = await startClientPeer({
      name: "bob-laptop",
      identity: bob,
      renown: tracker!.renown,
      switchboard: tracker!.switchboard,
      documentModels: [
        group,
        drive,
        AccountV1,
        ProjectV1,
        TicketV1,
        ViewV1,
        WorkspaceV1,
      ],
    });
    const remote = await peer.attachDrive(workspace.driveId);
    type Statuses = { statuses: { id: string; category: string }[] };
    const statuses = await until(
      async () => {
        peer!.syncManager.triggerPull(remote);
        const project = await peer!.client.read
          .get(projectId)
          .catch(() => null);
        return (
          (project?.state as unknown as { global?: Statuses } | undefined)
            ?.global?.statuses ?? []
        );
      },
      (list) => list.length > 0,
      30_000,
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;

    const policy = ticketPolicy(workspace.rosters, workspace.botAddress);
    const draft = await peer.client.read.newDocument("ticket-landia/ticket", {
      initialState: { auth: policy },
    });
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await peer.client.write.drives.addFile(
      workspace.driveId,
      draft,
    );
    await added.readable;
    const ticketId = added.documentId;
    const someoneElse = testWallet("carol").address.toLowerCase();
    await (
      await peer.client.write.execute(ticketId, "main", [
        Ticket.actions.initTicket({
          projectId,
          title: "Claimed as someone else's",
          description: "",
          revisionId: generateId(),
          statusId: todo.id,
          sortKey: "a0",
          priority: "NONE",
          source: "NATIVE",
          createdBy: { address: someoneElse, appKey: null, label: null },
          createdAt: "2020-01-01T00:00:00.000Z",
          at: new Date().toISOString(),
        } as never),
      ])
    ).readable;

    const row = await until(
      async () => {
        peer!.syncManager.triggerPull(remote);
        const listed = await tracker!.call<{ listTickets: { rows: Row[] } }>(
          LIST,
          { w: workspace.workspaceId, p: projectId },
          alice,
        );
        return listed.data?.listTickets.rows.find((r) => r.id === ticketId);
      },
      Boolean,
      30_000,
    );
    const init = (await readOperations(owner, ticketId)).find(
      (operation) => operation.type === "INIT_TICKET",
    )!;
    const signer = bob.address.toLowerCase();
    expect(init.signerAddress).toBe(signer);
    const operationTime = new Date(init.timestampUtcMs).toISOString();
    expect(row).toMatchObject({
      createdBy: signer,
      createdByKind: "HUMAN",
    });
    expect(new Date(row!.createdAt).toISOString()).toBe(operationTime);

    // The activity's creation entry: the signer, at the operation's time.
    await peer.stop();
    peer = undefined;
    await tracker!.stop();
    tracker = undefined;
    const created = (await activityOf(ticketId)).find(
      (entry) => entry.type === "ticket_created",
    );
    expect(created).toMatchObject({
      actor_address: signer,
      actor_kind: "HUMAN",
    });
    expect(new Date(created!.at).toISOString()).toBe(operationTime);
  }, 180_000);
});

/** The `activity` rows of a ticket, from the stopped Switchboard's read-model store. */
async function activityOf(ticketId: string) {
  const ph = join(dataDir, ".ph");
  const dir = readdirSync(ph)
    .filter((name) => /read/i.test(name))
    .map((name) => join(ph, name))
    .find(existsSync);
  if (!dir) throw new Error(`No read-model store under ${ph}`);
  const db = new PGlite(dir);
  try {
    const { rows: schemas } = await db.query<{ table_schema: string }>(
      `select distinct table_schema from information_schema.tables where table_name = 'activity'`,
    );
    const rows: {
      type: string;
      actor_address: string | null;
      actor_kind: string;
      at: string;
    }[] = [];
    for (const { table_schema } of schemas) {
      const found = await db.query<(typeof rows)[number]>(
        `select type, actor_address, actor_kind, at from "${table_schema}".activity where ticket_id = $1 order by at`,
        [ticketId],
      );
      rows.push(...found.rows);
    }
    return rows;
  } finally {
    await db.close();
  }
}
