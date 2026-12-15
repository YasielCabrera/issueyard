// 03 "Account preferences": favorites merge per item. Two devices of one
// account, each offline, add a different favorite to the account document
// in the home drive; after both sync, every copy holds both.
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Account } from "../../document-models/account/index.js";
import {
  AccountV1,
  AccountV2,
  AccountV3,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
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
let workspace: TrackerWorkspace;
let home: { driveId: string; documentId: string };
const peers: ClientPeer[] = [];

type Favorite = { id: string; kind: string; position: number };

async function device(name: string) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity: alice,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      AccountV2,
      AccountV3,
      ProjectV1,
      IssueV1,
      IssueV2,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(home.driveId);
  return { peer, pull: () => peer.syncManager.triggerPull(remote) };
}

async function favoritesOn(client: ClientPeer["client"]) {
  const document = await client.read.get(home.documentId).catch(() => null);
  if (!document) return undefined;
  const preferences = JSON.parse(
    (document.state as unknown as { global: { preferences: string } }).global
      .preferences || "{}",
  ) as { favorites?: Record<string, Favorite[]> };
  return (preferences.favorites?.[workspace.workspaceId] ?? [])
    .map((favorite) => favorite.id)
    .sort();
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "favorites");
  const account = await tracker.call<{
    account: { driveId: string; documentId: string };
  }>(`query { account { driveId documentId } }`, {}, alice);
  if (!account.data) throw new Error(JSON.stringify(account.errors));
  home = account.data.account;
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("favorites on two devices", () => {
  // AC 03-8
  it("keeps both favorites that two offline devices added", async () => {
    const laptop = await device("laptop");
    const phone = await device("phone");
    for (const { peer, pull } of [laptop, phone])
      await until(
        async () => (pull(), favoritesOn(peer.client)),
        (ids) => ids !== undefined,
        30_000,
      );

    laptop.peer.link.online = false;
    phone.peer.link.online = false;
    const [boardView, triageView] = [generateId(), generateId()].sort();
    const favorite = (id: string, position: number) =>
      Account.actions.setPreference({
        key: "favorites",
        scope: workspace.workspaceId,
        itemId: id,
        value: JSON.stringify({ id, kind: "view", position }),
        at: new Date().toISOString(),
      });
    await (
      await laptop.peer.client.write.execute(home.documentId, "main", [
        favorite(boardView, 1),
      ])
    ).readable;
    await (
      await phone.peer.client.write.execute(home.documentId, "main", [
        favorite(triageView, 1),
      ])
    ).readable;
    expect(await favoritesOn(laptop.peer.client)).toEqual([boardView]);
    expect(await favoritesOn(phone.peer.client)).toEqual([triageView]);

    laptop.peer.link.online = true;
    phone.peer.link.online = true;
    const both = [boardView, triageView];
    for (const client of [
      tracker.switchboard.client,
      laptop.peer.client,
      phone.peer.client,
    ])
      expect(
        await until(
          async () => {
            laptop.pull();
            phone.pull();
            return favoritesOn(client);
          },
          (ids) => JSON.stringify(ids) === JSON.stringify(both),
          30_000,
        ),
      ).toEqual(both);
  }, 180_000);
});
