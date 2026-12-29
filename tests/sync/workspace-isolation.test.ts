import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import type { DocumentOf, Operation } from "document-model";
import { expect, it } from "vitest";
import {
  IssueV1,
  IssueV2,
  ProjectV1,
  ReactorGroupV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
import { startTracker, until } from "../harness/tracker/index.js";
import {
  readOperations,
  startClientPeer,
  switchboardSyncManager,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

type IssueDocument = DocumentOf<typeof Issue>;

it("syncs only the selected workspace and preserves another with the same issue key", async () => {
  const tracker = await startTracker();
  let peer: ClientPeer | undefined;
  try {
    const owner = await tracker.identity("bob");
    const { switchboard, renown } = tracker;
    const server = switchboard.client;
    const create = async (slug: string) => {
      const workspace = await tracker.createWorkspace(owner, slug);
      const projectId = await tracker.createProject(owner, workspace, "APP");
      const issueId = await tracker.createIssue(workspace, projectId, slug);
      const issue = await until(
        () => server.read.get<IssueDocument>(issueId),
        (doc) => doc.state.global.number === 1,
        30_000,
      );
      expect(issue.state.global).toMatchObject({ number: 1, projectId });
      return { ...workspace, issueId };
    };
    const first = await create("north");
    const second = await create("south");
    expect(first.driveId).not.toBe(second.driveId);
    const registry = async () => {
      const result = await tracker.call<{
        account: {
          driveId: string;
          memberships: {
            workspaceId: string;
            driveId: string;
            leftAt: string | null;
          }[];
        };
      }>(
        "{ account { driveId memberships { workspaceId driveId leftAt } } }",
        {},
        owner,
      );
      expect(result.errors).toEqual([]);
      return result.data?.account;
    };
    const before = await registry();
    expect(before?.memberships).toHaveLength(2);
    for (const { workspaceId, driveId } of [first, second]) {
      expect(before?.memberships).toContainEqual({
        workspaceId,
        driveId,
        leftAt: null,
      });
      const drive = await server.read.get(driveId);
      expect(drive.header.meta?.preferredEditor).toBe("workspace-app");
    }
    const history = await readOperations(server, first.issueId);

    const selected = await startClientPeer({
      name: "selected-drive",
      identity: owner,
      renown,
      switchboard,
      documentModels: [
        reactorDriveDocumentModelModule,
        ReactorGroupV1,
        WorkspaceV1,
        ProjectV1,
        IssueV1,
        IssueV2,
      ],
    });
    peer = selected;
    const attach = async (workspace: typeof first, title: string) => {
      const remote = await selected.attachDrive(workspace.driveId);
      const synced = await until(
        async () => {
          selected.syncManager.triggerPull(remote);
          return selected.client.read
            .get<IssueDocument>(workspace.issueId)
            .catch(() => undefined);
        },
        (doc) => doc?.state.global.number === 1,
        30_000,
      );
      expect(synced?.state.global).toMatchObject({ title, number: 1 });
      return remote;
    };
    const south = await attach(second, "south");

    const rename = Issue.actions.setTitle({
      title: "Updated south",
      at: new Date().toISOString(),
    });
    await (
      await selected.client.write.execute(second.issueId, "main", [rename])
    ).readable;
    const updated = await until(
      async () => {
        selected.syncManager.triggerPull(south);
        return server.read.get<IssueDocument>(second.issueId);
      },
      (doc) => doc.state.global.title === "Updated south",
      30_000,
    );
    expect(updated.state.global).toMatchObject({
      title: "Updated south",
      number: 1,
    });
    for (const [type, id] of [
      ["powerhouse/reactor-drive", second.driveId],
      ["issueyard/workspace", second.workspaceId],
      ["issueyard/issue", second.issueId],
    ]) {
      const page = await selected.client.read.find({ type });
      expect(page.results.map((doc) => doc.header.id)).toEqual([id]);
    }
    // Joining a second organization in the same Reactor must keep both copies.
    await attach(first, "north");
    const retained = await selected.client.read.get<IssueDocument>(
      second.issueId,
    );
    expect(retained.state.global).toMatchObject({
      title: "Updated south",
      number: 1,
    });
    const drives = await selected.client.read.find({
      type: "powerhouse/reactor-drive",
    });
    expect(drives.results.map((doc) => doc.header.id).sort()).toEqual(
      [first.driveId, second.driveId].sort(),
    );
    expect(await readOperations(server, first.issueId)).toEqual(history);
    expect(await registry()).toEqual(before);
  } finally {
    await peer?.stop();
    await tracker.stop();
  }
}, 120_000);

it(
  "drains a quiet drive beyond the owner's outbox limit without another edit",
  { tags: ["slow"], timeout: 180000 },
  async () => {
    const tracker = await startTracker();
    let peer: ClientPeer | undefined;
    try {
      const owner = await tracker.identity("alice");
      const { switchboard, renown } = tracker;
      const workspace = await tracker.createWorkspace(owner, "queue");
      const project = await tracker.createProject(owner, workspace, "PG");
      const ids: string[] = [];
      for (let i = 0; i < 5; i++)
        ids.push(await tracker.createIssue(workspace, project, "Issue " + i));
      const numbered = (docs: IssueDocument[]) =>
        docs.length === ids.length &&
        docs.every((doc) => "global" in doc.state && !!doc.state.global.number);
      const original = await until(
        () => switchboard.client.read.getMany<IssueDocument>(ids),
        numbered,
        30000,
      );
      expect(numbered(original)).toBe(true);
      const manager = switchboardSyncManager(switchboard);
      // Powerhouse cuts an outbox at this limit. Force several cuts.
      const config = Reflect.get(manager, "config") as {
        maxHeldOperationsPerRemote: number;
      };
      expect(config.maxHeldOperationsPerRemote).toBe(10000);
      config.maxHeldOperationsPerRemote = 100;
      const replica = await startClientPeer({
        name: "quiet-replica",
        identity: owner,
        renown,
        switchboard,
        documentModels: [
          reactorDriveDocumentModelModule,
          ReactorGroupV1,
          WorkspaceV1,
          ProjectV1,
          IssueV1,
          IssueV2,
        ],
      });
      peer = replica;
      const name = await replica.attachDrive(workspace.driveId);
      const copied = await until(
        async () => {
          replica.syncManager.triggerPull(name);
          return replica.client.read
            .getMany<IssueDocument>(ids)
            .catch(() => []);
        },
        numbered,
        45000,
      );
      expect(numbered(copied)).toBe(true);
      // A drive is a long stream of signed relationship additions. The
      // snapshot left by a load must match a replay from the stored history.
      const drive = workspace.driveId;
      const ownerHistory = await readOperations(
        switchboard.client,
        drive,
        "document",
      );
      const history = await until(
        async () => {
          replica.syncManager.triggerPull(name);
          return readOperations(replica.client, drive, "document");
        },
        (rows) => rows.length >= ownerHistory.length,
        30_000,
      );
      expect(history.map((op) => op.actionId)).toEqual(
        ownerHistory.map((op) => op.actionId),
      );
      const cache = replica.writeCache;
      const latest = () => cache.getState(drive, "document", "main");
      const warm = structuredClone(await latest());
      cache.invalidate(drive, "document", "main");
      const replay = await latest();
      expect(warm.state).toEqual(replay.state);
      expect(warm.operations.document.at(-1)).toEqual(
        replay.operations.document.at(-1),
      );
      for (const revision of [-1, 0]) {
        const start = await cache.getState(drive, "document", "main", revision);
        expect(start.header.revision.document).toBe(revision + 1);
        expect(start.operations.document.map((op) => op.action.type)).toEqual([
          "CREATE_DOCUMENT",
        ]);
      }
      for (const id of ids) {
        const stored = await readOperations(switchboard.client, id);
        const received = await until(
          () => {
            replica.syncManager.triggerPull(name);
            return readOperations(replica.client, id);
          },
          (rows) => rows.length >= stored.length,
          30_000,
        );
        expect(received).toEqual(stored);
      }

      // Deliver real signed links out of order. The same tail would arrive
      // in several requests when an owner streams a busy drive in pages.
      replica.link.online = false;
      const late = await tracker.createIssue(workspace, project, "Late link");
      const early = await tracker.createIssue(workspace, project, "Early link");
      const next = await tracker.createIssue(workspace, project, "Next link");
      const additions = (
        await switchboard.client.read.getOperations(drive, {
          scopes: ["document"],
        })
      ).results.filter(
        (op) =>
          op.action.type === "ADD_RELATIONSHIP" &&
          [late, early, next].includes(
            (op.action.input as { targetId: string }).targetId,
          ),
      );
      expect(additions).toHaveLength(3);
      const addLink = async (op: Operation) => {
        const job = await replica.reactor.load(drive, "main", [op]);
        const result = await replica.client.read.waitForJob(job);
        expect(result.status).not.toBe("FAILED");
      };
      await addLink(additions[1]);
      await addLink(additions[0]);
      const settled = await readOperations(replica.client, drive, "document");
      const reordered = settled.slice(history.length);
      expect(reordered.some((op) => op.skip > 0)).toBe(true);
      expect(reordered.slice(-2).map((op) => op.actionId)).toEqual(
        additions.slice(0, 2).map((op) => op.action.id),
      );
      expect(
        reordered.every(
          (op) => op.signerAppKey === switchboard.identity.appKey,
        ),
      ).toBe(true);
      await addLink(additions[2]);
      const final = await readOperations(replica.client, drive, "document");
      expect(final.slice(settled.length)).toMatchObject([
        { actionId: additions[2].action.id, skip: 0 },
      ]);
      const merged = structuredClone(await latest());
      cache.invalidate(drive, "document", "main");
      const rebuilt = await latest();
      expect(merged.state).toEqual(rebuilt.state);
      expect(merged.operations.document.at(-1)).toEqual(
        rebuilt.operations.document.at(-1),
      );
    } finally {
      await peer?.stop();
      await tracker.stop();
    }
  },
);
