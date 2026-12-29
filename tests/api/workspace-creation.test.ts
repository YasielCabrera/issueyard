import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { DocumentPermissionService } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import { describe, it, expect, onTestFinished, vi } from "vitest";
import { IssueIndex } from "../../processors/issue-index/index.js";
import type { DB } from "../../processors/issue-index/schema.js";
import type {
  AdminContext,
  WorkspaceState,
} from "../../subgraphs/issueyard/admin.js";
import {
  membershipStatus,
  myMemberships,
} from "../../subgraphs/issueyard/members.js";
import { startTracker } from "../harness/tracker/index.js";

describe("repeatable organization creation", () => {
  it("reuses a committed organization across concurrent and lost responses", async () => {
    const owner = await startTracker();
    onTestFinished(() => owner.stop());
    const alice = await owner.identity("alice");
    await owner.call("mutation {createAccount {address}}", {}, alice);
    const create = (requestId: string, slug: string) =>
      owner.call<{
        createWorkspace: { workspaceId: string; driveId: string; slug: string };
      }>(
        "mutation($input:CreateWorkspaceInput!){createWorkspace(input:$input){workspaceId driveId slug}}",
        { input: { name: slug, slug, requestId } },
        alice,
      );
    const [a, b] = await Promise.all([
      create("create-1", "north"),
      create("create-1", "north"),
    ]);
    expect(a.errors).toEqual([]);
    expect(a.data?.createWorkspace.workspaceId).toBeTruthy();
    expect(b).toEqual(a);
    expect(await create("create-1", "north")).toEqual(a);
    const other = await create("create-2", "south");
    expect(other.errors).toEqual([]);
    expect(other.data?.createWorkspace.driveId).not.toBe(
      a.data?.createWorkspace.driveId,
    );
    const conflict = await create("create-1", "west");
    expect(conflict.errors[0]?.extensions?.code).toBe("INVALID_INPUT");
    const wrongKey = await create("create-3", "north");
    expect(wrongKey.errors[0]?.extensions?.code).toBe("SLUG_TAKEN");
    const account = await owner.call<{
      account: { memberships: { slug: string }[] };
    }>("{account{memberships{slug}}}", {}, alice);
    expect(account.data?.account.memberships.map((m) => m.slug).sort()).toEqual(
      ["north", "south"],
    );
  }, 180000);

  it("frees the slug when a client that can't resume fails, and finishes a home that stopped halfway", async () => {
    const owner = await startTracker();
    onTestFinished(() => owner.stop());
    const alice = await owner.identity("alice");
    const { read, write } = owner.switchboard.client;
    // A stop between the drive and its account document.
    const { utils } = await read.getDocumentModelModule(
      "powerhouse/reactor-drive",
    );
    const drive = (utils as { createDocument(): PHDocument }).createDocument();
    drive.header.slug = "account-" + alice.address.toLowerCase().slice(2, 10);
    await (
      await write.create(drive)
    ).readable;
    const account = () =>
      owner.call<{ createAccount: { address: string; driveId: string } }>(
        "mutation {createAccount {address driveId}}",
        {},
        alice,
      );
    const made = await account();
    expect(made.errors).toEqual([]);
    expect(made.data?.createAccount.driveId).toBe(drive.header.id);
    expect(await account()).toEqual(made);

    const grant = vi
      .spyOn(DocumentPermissionService.prototype, "grantPermission")
      .mockRejectedValueOnce(new Error("connection reset"));
    onTestFinished(() => grant.mockRestore());
    const create = () =>
      owner.call<{ createWorkspace: { slug: string } }>(
        'mutation{createWorkspace(input:{name:"North",slug:"north"}){slug}}',
        {},
        alice,
      );
    expect((await create()).errors).not.toEqual([]);
    const retried = await create();
    expect(retried.errors).toEqual([]);
    expect(retried.data?.createWorkspace.slug).toBe("north");
  }, 120000);

  it(
    "isolates incomplete or conflicting organizations and recovers without rewriting their history",
    { tags: ["slow"], timeout: 180000 },
    async () => {
      const owner = await startTracker();
      onTestFinished(() => owner.stop());
      const alice = await owner.identity("alice");
      const north = await owner.createWorkspace(alice, "north");
      const south = await owner.createWorkspace(alice, "south");
      const west = await owner.createWorkspace(alice, "west");
      const read = owner.switchboard.client.read;
      const { global } = (await read.get(north.workspaceId))
        .state as unknown as {
        global: WorkspaceState;
      };
      const { api } = owner.switchboard.handle as unknown as {
        api: { relationalDb: IRelationalDb };
      };
      const index = await api.relationalDb.createNamespace<DB>(
        IssueIndex.getNamespace(""),
      );
      // Alter just the read view. The owner keeps its real index, signed
      // documents, role rosters and relationships throughout the test.
      let parents: string[] | undefined;
      let linksAvailable = true;
      let rosterAvailable = true;
      const context = {
        index,
        caller: alice.address.toLowerCase(),
        host: { key: global.switchboard.appKey },
        botRead: {
          get: read.get.bind(read),
          find: read.find.bind(read),
          getOutgoingRelationshipEdges:
            read.getOutgoingRelationshipEdges.bind(read),
          getOperations: (...args: Parameters<typeof read.getOperations>) => {
            if (!rosterAvailable && args[0] === north.rosters.owners)
              throw new Error("Roster is still syncing");
            return read.getOperations(...args);
          },
          getIncomingRelationshipEdges: async (
            ...args: Parameters<typeof read.getIncomingRelationshipEdges>
          ) => {
            if (args[0] === north.workspaceId && !linksAvailable)
              throw new Error("Drive links are still syncing");
            const page = await read.getIncomingRelationshipEdges(...args);
            if (args[0] !== north.workspaceId || !parents) return page;
            return {
              ...page,
              results: parents.map((sourceId) => ({
                ...page.results[0],
                sourceId,
              })),
            };
          },
        },
      } as unknown as AdminContext;
      const list = async () =>
        (await myMemberships(context)).map((m) => m.slug).sort();
      const status = async (driveId = north.driveId) =>
        (
          await membershipStatus(context, {
            workspaceId: north.workspaceId,
            driveId,
          })
        ).state;
      const history = () =>
        Promise.all(
          [north, south, west].flatMap(({ driveId, workspaceId }) =>
            [driveId, workspaceId].map(
              async (id) =>
                (await read.getOperations(id, { branch: "main" })).results,
            ),
          ),
        );
      const before = await history();
      for (const operations of before)
        expect(operations.length).toBeGreaterThan(0);
      expect(await list()).toEqual(["north", "south", "west"]);
      expect(await status(south.driveId)).toBe("UNKNOWN");

      parents = [];
      expect(await list()).toEqual(["south", "west"]);
      expect(await status()).toBe("UNKNOWN");
      parents = [south.driveId];
      expect(await list()).toEqual(["west"]);
      expect(await status()).toBe("UNKNOWN");
      parents = [north.driveId, south.driveId];
      expect(await list()).toEqual(["west"]);
      expect(await status()).toBe("UNKNOWN");

      parents = undefined;
      linksAvailable = false;
      expect(await list()).toEqual(["south", "west"]);
      expect(await status()).toBe("UNKNOWN");
      linksAvailable = true;
      rosterAvailable = false;
      expect(await status()).toBe("UNKNOWN");
      expect(await list()).toEqual(["south", "west"]);
      rosterAvailable = true;
      expect(await status()).toBe("MEMBER");
      expect(await list()).toEqual(["north", "south", "west"]);
      expect(await history()).toEqual(before);
    },
  );
});
