// 05 "Sub-issues": two devices, each offline, set parents that close a
// loop neither could see. When both sync, the owner's automation clears the
// parent of the issue whose SET_PARENT is the later one, with reason LOOP,
// and the index's activity names why. The index is read from its store
// after the Switchboard stops, since no API field serves activity before M5.
import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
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

const dataDir = freshDataDir("parent-loop");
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
      IssueV1,
      IssueV2,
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
  workspace = await tracker.createWorkspace(alice, "loops");
  projectId = await tracker.createProject(alice, workspace, "LP");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("a parent loop made offline", () => {
  // AC 05-8
  it("ends with the later SET_PARENT's parent cleared by the bot and an activity entry saying why", async () => {
    const a = await tracker!.createIssue(workspace, projectId, "Issue A");
    const b = await tracker!.createIssue(workspace, projectId, "Issue B");
    const laptop = await device("laptop");
    const desktop = await device("desktop");
    for (const { peer, pull } of [laptop, desktop])
      for (const id of [a, b])
        await until(
          async () => (pull(), parentOn(peer.client, id)),
          (parent) => parent === null,
          30_000,
        );

    laptop.peer.link.online = false;
    desktop.peer.link.online = false;
    const set = async (peer: ClientPeer, id: string, parentId: string) =>
      (
        await peer.client.write.execute(id, "main", [
          Issue.actions.setParent({
            parentId,
            at: new Date().toISOString(),
          }),
        ])
      ).readable;
    await set(laptop.peer, a, b);
    // A later timestamp for the desktop's operation.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await set(desktop.peer, b, a);
    expect(await parentOn(laptop.peer.client, a)).toBe(b);
    expect(await parentOn(desktop.peer.client, b)).toBe(a);

    laptop.peer.link.online = true;
    desktop.peer.link.online = true;
    const owner = tracker!.switchboard.client;
    const bot = workspace.botAddress.toLowerCase();
    const botParentChanges = async (id: string) =>
      (await readOperations(owner, id)).filter(
        (operation) =>
          operation.type === "SET_PARENT" && operation.signerAddress === bot,
      );
    // The operation lands in the log before the document state shows it, so
    // wait for both.
    await until(
      async () => {
        laptop.pull();
        desktop.pull();
        return {
          changes: await botParentChanges(b),
          parent: await parentOn(owner, b),
        };
      },
      ({ changes, parent }) => changes.length > 0 && parent === null,
      30_000,
    );
    expect(await parentOn(owner, a)).toBe(b);
    expect(await parentOn(owner, b)).toBeNull();

    // The clearing operation is the bot's, with the reason, on B only.
    const cleared = await botParentChanges(b);
    expect(cleared).toHaveLength(1);
    expect(cleared[0].input).toMatchObject({ parentId: null, reason: "LOOP" });
    expect(cleared[0].error).toBeNull();
    expect(await botParentChanges(a)).toEqual([]);

    // Both devices end with the owner's tree.
    for (const { peer, pull } of [laptop, desktop])
      expect(
        await until(
          async () => (pull(), parentOn(peer.client, b)),
          (parent) => parent === null,
          30_000,
        ),
      ).toBeNull();
    expect(await parentOn(laptop.peer.client, a)).toBe(b);

    // The index's activity entry for B names the rule.
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const peer of peers.splice(0)) await peer.stop();
    await tracker!.stop();
    tracker = undefined;
    const entries = await activityOf(b);
    const loop = entries.filter((entry) => entry.type === "set_parent");
    expect(loop.at(-1)).toMatchObject({
      actor_kind: "BOT",
      summary: {
        changes: [{ field: "parentId", from: a, to: null }],
        reason: "LOOP",
      },
    });
  }, 180_000);
});

/** The `activity` rows of an issue, read from the stopped Switchboard's read-model store. */
async function activityOf(issueId: string) {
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
        `select type, actor_kind, summary from "${table_schema}".activity where issue_id = $1 order by at`,
        [issueId],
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
