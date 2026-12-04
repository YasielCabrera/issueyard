// 05 "Sub-tickets": two devices, each offline, set parents that together
// make a chain of 9 levels, while each device sees a chain within the limit
// of 8. When both sync, the owner's automation clears the parent of the
// ticket whose SET_PARENT is the later one, with reason DEPTH, and the
// index's activity names why. The index is read from its store after the
// Switchboard stops, since no API field serves activity before M5.
import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { IReactorClient } from "@powerhousedao/reactor";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { ruleText } from "../../packages/activity/src/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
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

const dataDir = freshDataDir("parent-depth");
let tracker: Tracker | undefined;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

async function device(name: string) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker!.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity: alice,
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
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  return { peer, pull: () => peer.syncManager.triggerPull(remote) };
}

type Parent = { parentId: string | null };
async function parentOn(
  client: ClientPeer["client"],
  id: string,
): Promise<string | null | undefined> {
  const document = await client.read.get(id).catch(() => null);
  return document
    ? (document.state as unknown as { global: Parent }).global.parentId
    : undefined;
}

beforeAll(async () => {
  tracker = await startTracker({ dataDir, keepData: true });
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "depths");
  projectId = await tracker.createProject(alice, workspace, "DP");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("a chain made too deep offline", () => {
  it("ends with the later SET_PARENT's parent cleared by the bot and an activity entry saying why", async () => {
    const owner = tracker!.switchboard.client;
    const setParent = async (
      client: IReactorClient,
      id: string,
      parentId: string,
    ) =>
      (
        await client.write.execute(id, "main", [
          Ticket.actions.setParent({
            parentId,
            at: new Date().toISOString(),
          }),
        ])
      ).readable;
    // Two chains of 4 levels, R1 > R2 > R3 > R4 and S1 > S2 > S3 > S4, and X.
    const chain = async (name: string) => {
      const ids: string[] = [];
      for (let level = 1; level <= 4; level += 1) {
        const id = await tracker!.createTicket(
          workspace,
          projectId,
          `${name}${level}`,
        );
        if (ids.length) await setParent(owner, id, ids.at(-1)!);
        ids.push(id);
      }
      return ids;
    };
    const r = await chain("R");
    const s = await chain("S");
    const x = await tracker!.createTicket(workspace, projectId, "X");
    const expected = new Map<string, string | null>([
      [r[0], null],
      [r[1], r[0]],
      [r[2], r[1]],
      [r[3], r[2]],
      [s[0], null],
      [s[1], s[0]],
      [s[2], s[1]],
      [s[3], s[2]],
      [x, null],
    ]);
    const laptop = await device("laptop");
    const desktop = await device("desktop");
    for (const { peer, pull } of [laptop, desktop])
      for (const [id, parent] of expected)
        await until(
          async () => {
            pull();
            return parentOn(peer.client, id);
          },
          (value) => value === parent,
          30_000,
        );

    laptop.peer.link.online = false;
    desktop.peer.link.online = false;
    // The laptop's chain: R1 > ... > R4 > S1 > ... > S4, 8 levels.
    await setParent(laptop.peer.client, s[0], r[3]);
    // A later timestamp for the desktop's operation.
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The desktop's chain: S1 > ... > S4 > X, 5 levels.
    await setParent(desktop.peer.client, x, s[3]);

    laptop.peer.link.online = true;
    desktop.peer.link.online = true;
    const bot = workspace.botAddress.toLowerCase();
    const botParentChanges = async (id: string) =>
      (await readOperations(owner, id)).filter(
        (operation) =>
          operation.type === "SET_PARENT" &&
          operation.signerAddress === bot &&
          (operation.input as { reason?: string }).reason !== undefined,
      );
    await until(
      async () => {
        laptop.pull();
        desktop.pull();
        // The view of the document follows its operations a moment later.
        return {
          changes: await botParentChanges(x),
          parent: await parentOn(owner, x),
        };
      },
      ({ changes, parent }) => changes.length > 0 && parent === null,
      30_000,
    );
    // The merged chain had 9 levels; X, whose SET_PARENT is later, leaves it.
    expect(await parentOn(owner, s[0])).toBe(r[3]);
    expect(await parentOn(owner, x)).toBeNull();
    const cleared = await botParentChanges(x);
    expect(cleared).toHaveLength(1);
    expect(cleared[0].input).toMatchObject({ parentId: null, reason: "DEPTH" });
    expect(cleared[0].error).toBeNull();
    for (const id of [...r, ...s])
      expect(await botParentChanges(id)).toEqual([]);

    // Both devices end with the owner's tree.
    for (const { peer, pull } of [laptop, desktop]) {
      expect(
        await until(
          async () => {
            pull();
            return parentOn(peer.client, x);
          },
          (parent) => parent === null,
          30_000,
        ),
      ).toBeNull();
      expect(
        await until(
          async () => {
            pull();
            return parentOn(peer.client, s[0]);
          },
          (parent) => parent === r[3],
          30_000,
        ),
      ).toBe(r[3]);
    }

    // The index's activity entry for X names the rule.
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const peer of peers.splice(0)) await peer.stop();
    await tracker!.stop();
    tracker = undefined;
    const entries = await activityOf(x);
    const last = entries.filter((entry) => entry.type === "set_parent").at(-1);
    expect(last).toMatchObject({
      actor_kind: "BOT",
      summary: {
        changes: [{ field: "parentId", from: s[3], to: null }],
        reason: "DEPTH",
      },
    });
    expect(
      ruleText({
        type: last!.type,
        family: "FIELDS",
        summary: last!.summary as Record<string, unknown>,
      }),
    ).toBe("Parent removed: more than 8 levels");
  }, 240_000);
});

/** The `activity` rows of a ticket, read from the stopped Switchboard's read-model store. */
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
    const rows: { type: string; actor_kind: string; summary: unknown }[] = [];
    for (const { table_schema } of schemas) {
      const found = await db.query<{
        type: string;
        actor_kind: string;
        summary: unknown;
      }>(
        `select type, actor_kind, summary from "${table_schema}".activity where ticket_id = $1 order by at`,
        [ticketId],
      );
      rows.push(...found.rows);
    }
    return rows.map((row) => ({
      ...row,
      summary:
        typeof row.summary === "string"
          ? (JSON.parse(row.summary) as unknown)
          : row.summary,
    }));
  } finally {
    await db.close();
  }
}
