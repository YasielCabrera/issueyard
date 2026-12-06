import { afterEach, describe, expect, it, vi } from "vitest";
import { Workspace } from "../../document-models/workspace/index.js";
import { signedBy } from "../../document-models/shared/testing.js";
import {
  Notifier,
  setStuckDocumentLister,
  stuckDocuments,
} from "../../processors/notifier/index.js";
import {
  ALICE,
  BOT_ADDRESS,
  BOT_KEY,
} from "../../tests/harness/operations/fixtures.js";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  BOB,
  BOB_KEY,
  inboxWorld,
  profile,
  type InboxWorld,
} from "../../tests/harness/inbox/index.js";
import { fail } from "./errors.js";
import * as inbox from "./inbox.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import * as reads from "./reads.js";
import type { TicketLandiaSubgraph } from "./index.js";

vi.mock("./owner-guard.js", () => ({
  requireOwnedWorkspace: vi.fn(() => Promise.resolve()),
}));

vi.setConfig({ testTimeout: 60_000 });
const T0 = "2026-01-01T00:00:00.000Z";

let w: InboxWorld | undefined;
afterEach(async () => {
  setStuckDocumentLister(undefined);
  vi.restoreAllMocks();
  await w?.close();
  w = undefined;
});

const ALL = () => Promise.resolve({ kind: "all" as const });
const as = (address: string) => ({ user: { address } });
const bob = { address: BOB, appKey: BOB_KEY };

/** The parts of the subgraph the inbox resolvers use, over the test database. */
function subgraphOf(
  world: InboxWorld,
  extra: Partial<TicketLandiaSubgraph> = {},
) {
  return {
    scope: (request: { user: { address: string } }, workspaceId: string) =>
      reads.scopeOf(world.indexStore, workspaceId, request.user.address, ALL),
    index: () => world.indexStore,
    relationalDb: world.db,
    ...extra,
  } as unknown as TicketLandiaSubgraph;
}

const comment = (
  world: InboxWorld,
  ticketId: string,
  id: string,
  body: string,
  signer = bob,
) =>
  world.docs.ticketOp(
    ticketId,
    "ADD_COMMENT",
    (s) =>
      (s.comments as unknown[]).push({
        id,
        body,
        parentId: null,
        deletedAt: null,
        internal: false,
        author: signer,
        reactions: [],
      }),
    { input: { id, body, internal: false }, signer },
  );
const assign = (
  world: InboxWorld,
  ticketId: string,
  address: string,
  signer = bob,
) =>
  world.docs.ticketOp(
    ticketId,
    "ADD_ASSIGNEE",
    (s) => s.assignees.push({ address }),
    {
      input: { address },
      signer,
    },
  );

async function seeded(options: { autoWatch?: boolean } = {}) {
  const world = await inboxWorld(options);
  w = world;
  await world.deliver(
    world.docs.initWorkspace(),
    world.docs.initProject("p1", "TL"),
    world.docs.initTicket("t1", "p1"),
    world.docs.assignNumber("t1", 1),
  );
  return world;
}

describe("the inbox queries", () => {
  it("lists a caller's own rows newest first, with the ticket's key, title and status", async () => {
    const world = await seeded();
    await world.deliver(assign(world, "t1", ALICE));
    const sub = subgraphOf(world);
    const page = await inbox.inbox(sub, as(ALICE), {
      workspaceId: "w1",
      first: 50,
    });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({
      type: "ASSIGNED",
      ticketKey: "TL-1",
      ticketTitle: "Ticket t1",
      ticketStatusId: "todo",
      ticketArchived: false,
      projectKey: "TL",
      actor: { kind: "HUMAN", address: BOB },
    });
    expect(await inbox.count(sub, as(ALICE), "w1")).toMatchObject({
      unread: 1,
    });
    expect(await inbox.count(sub, as(BOB), "w1")).toMatchObject({ unread: 0 });
    await expect(
      inbox.inbox(sub, as(ALICE), { workspaceId: "w1", first: 101 }),
    ).rejects.toMatchObject({ extensions: { code: "LIMIT_EXCEEDED" } });
  });

  it("pages by keyset", async () => {
    const world = await seeded();
    for (const n of [1, 2, 3]) {
      world.clock.advance(1000);
      await world.deliver(comment(world, "t1", `c${n}`, `hello ${n}`));
    }
    const sub = subgraphOf(world);
    const first = await inbox.inbox(sub, as(ALICE), {
      workspaceId: "w1",
      first: 2,
    });
    const second = await inbox.inbox(sub, as(ALICE), {
      workspaceId: "w1",
      first: 2,
      after: first.endCursor,
    });
    expect([...first.rows, ...second.rows].map((r) => r.commentId)).toEqual([
      "c3",
      "c2",
      "c1",
    ]);
    expect([first.hasMore, second.hasMore]).toEqual([true, false]);
  });

  it("hides the items of a deleted ticket", async () => {
    const world = await seeded();
    await world.deliver(assign(world, "t1", ALICE));
    await world.deliver(world.docs.deleteTicket("t1"));
    const page = await inbox.inbox(subgraphOf(world), as(ALICE), {
      workspaceId: "w1",
      first: 10,
    });
    expect(page.rows).toEqual([]);
  });

  // AC 11-10
  it("shows a member nothing of the earlier items of a project they no longer read", async () => {
    const world = await seeded();
    world.docs.drives.set("pr", "drive-restricted");
    world.docs.drives.set("t9", "drive-restricted");
    world.rosterMembers["r-pr"] = [ALICE, BOB];
    await world.deliver(
      world.docs.initProject("pr", "RS"),
      world.docs.projectOp("pr", "SET_RESTRICTED", (s) => {
        s.restricted = true;
        s.rosterId = "r-pr";
      }),
      world.docs.initTicket("t9", "pr"),
      world.docs.assignNumber("t9", 1),
    );
    await world.deliver(assign(world, "t1", ALICE), assign(world, "t9", ALICE));
    const reading = (restricted: boolean) =>
      subgraphOf(world, {
        scope: (request: { user: { address: string } }, workspaceId: string) =>
          reads.scopeOf(
            world.indexStore,
            workspaceId,
            request.user.address,
            (driveId) =>
              Promise.resolve(
                driveId === "drive-restricted" && !restricted
                  ? { kind: "none" as const }
                  : { kind: "all" as const },
              ),
          ),
      });
    const keys = async (sub: TicketLandiaSubgraph) =>
      (await inbox.inbox(sub, as(ALICE), { workspaceId: "w1", first: 10 })).rows
        .map((row) => String(row.ticketKey))
        .sort((a, b) => a.localeCompare(b));
    expect(await keys(reading(true))).toEqual(["RS-1", "TL-1"]);
    expect(await inbox.count(reading(true), as(ALICE), "w1")).toMatchObject({
      unread: 2,
    });

    expect(await keys(reading(false))).toEqual(["TL-1"]);
    expect(await inbox.count(reading(false), as(ALICE), "w1")).toMatchObject({
      unread: 1,
    });
    const hidden = (await world.rows()).find((row) => row.ticket_id === "t9")!;
    expect(
      await inbox.inboxItem(reading(false), as(ALICE), {
        workspaceId: "w1",
        id: hidden.id,
      }),
    ).toBeNull();
  });

  // AC 11-27
  it("reads the first line of a comment from activity under the read filter", async () => {
    const world = await seeded();
    const op = comment(world, "t1", "c1", "First line\nsecond line");
    await world.deliver(op);
    const page = await inbox.inbox(subgraphOf(world), as(ALICE), {
      workspaceId: "w1",
      first: 10,
    });
    expect(page.rows[0]).toMatchObject({
      type: "COMMENTED",
      excerpt: "First line",
    });
    expect(JSON.stringify(await world.rows())).not.toContain("First line");
  });

  it("drops a redacted comment's excerpt from the inbox", async () => {
    const world = await seeded();
    await world.deliver(comment(world, "t1", "c1", "Secret words"));
    const read = async () =>
      (
        await inbox.inbox(subgraphOf(world), as(ALICE), {
          workspaceId: "w1",
          first: 10,
        })
      ).rows[0];
    expect(await read()).toMatchObject({ excerpt: "Secret words" });
    await world.deliver(
      world.docs.ticketOp(
        "t1",
        "REDACT_COMMENT",
        (s) => {
          const target = (s.comments as { id: string; body: string }[]).find(
            (c) => c.id === "c1",
          )!;
          target.body = "[redacted]";
        },
        { input: { id: "c1", at: T0 }, signer: bob },
      ),
    );
    expect(await read()).toMatchObject({ excerpt: null });
  });

  // AC 11-27
  it("reads the excerpt of a comment imported from GitHub, which names no GitHub user", async () => {
    const world = await seeded();
    const botSigner = { address: BOT_ADDRESS, appKey: BOT_KEY };
    const body = "From GitHub\nmore";
    const imported = world.docs.ticketOp(
      "t1",
      "IMPORT_REMOTE_COMMENT",
      (s) =>
        (s.comments as unknown[]).push({
          id: "g1",
          body,
          parentId: null,
          deletedAt: null,
          internal: false,
          author: botSigner,
          reactions: [],
        }),
      {
        input: {
          id: "g1",
          body,
          internal: false,
          github: { commentId: 1, authorLogin: "octo" },
        },
        signer: botSigner,
      },
    );
    await world.deliver(imported);
    const row = await world.indexStore
      .selectFrom("activity")
      .select("summary")
      .where("operation_id", "=", imported.operation.id)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(row.summary)).not.toContain("octo");
    const page = await inbox.inbox(subgraphOf(world), as(ALICE), {
      workspaceId: "w1",
      first: 10,
    });
    expect(page.rows[0]).toMatchObject({
      type: "COMMENTED",
      excerpt: "From GitHub",
    });
  });
});

describe("the inbox mutations", () => {
  it("each check that this Switchboard owns the workspace before changing a row", async () => {
    const world = await seeded();
    await world.deliver(assign(world, "t1", ALICE));
    const entries = new Map<
      string,
      { resolve: (call: object) => Promise<unknown> }
    >();
    const record =
      (kind: string) =>
      (name: string, definition: { resolve?: never; subscribe?: never }) => {
        if (kind === "mutation") entries.set(name, definition as never);
        return definition;
      };
    inbox.inboxEntries({
      query: record("query"),
      subscription: record("subscription"),
      mutation: record("mutation"),
    } as never);
    const args = {
      workspaceId: "w1",
      ids: [(await world.rows())[0].id],
      read: true,
      kind: "READ",
      autoWatch: true,
    };
    const owned = vi.mocked(requireOwnedWorkspace);
    owned.mockImplementation(() =>
      fail("NOT_OWNER", "Another Switchboard owns this workspace."),
    );
    try {
      expect([...entries.keys()].sort()).toEqual([
        "deleteNotifications",
        "deleteNotificationsWhere",
        "markAllNotificationsRead",
        "retryNotifier",
        "setAutoWatch",
        "setNotificationsRead",
        "snoozeNotifications",
      ]);
      for (const [name, entry] of entries) {
        owned.mockClear();
        await expect(
          entry.resolve({
            args,
            request: as(ALICE),
            subgraph: Object.assign(subgraphOf(world), {
              adminContext: () => ({}),
            }),
          }),
          name,
        ).rejects.toMatchObject({ extensions: { code: "NOT_OWNER" } });
        expect(owned, name).toHaveBeenCalledWith({}, "w1");
      }
    } finally {
      owned.mockImplementation(() => Promise.resolve());
    }
    expect(await inbox.count(subgraphOf(world), as(ALICE), "w1")).toMatchObject(
      { unread: 1 },
    );
    expect(await world.rows()).toHaveLength(1);
  });

  // AC 18-11
  it("skips the ids of another member's notifications and counts only the caller's", async () => {
    const world = await seeded();
    await world.deliver(
      assign(world, "t1", ALICE),
      assign(world, "t1", BOB, { address: ALICE, appKey: "did:key:alice" }),
    );
    const sub = subgraphOf(world);
    const [alicesRow] = (await world.rows()).filter((r) => r.address === ALICE);
    const [bobsRow] = (await world.rows()).filter((r) => r.address === BOB);
    const changed = await inbox.setNotificationsRead(sub, as(BOB), {
      workspaceId: "w1",
      ids: [alicesRow.id, bobsRow.id],
      read: true,
    });
    expect(changed).toBe(1);
    expect(await inbox.count(sub, as(ALICE), "w1")).toMatchObject({
      unread: 1,
    });
    expect(
      await inbox.deleteNotifications(sub, as(BOB), {
        workspaceId: "w1",
        ids: [alicesRow.id],
      }),
    ).toBe(0);
    expect(await inbox.count(sub, as(ALICE), "w1")).toMatchObject({
      unread: 1,
    });
  });

  it("limits the ids to 500 and refuses a snooze in the past", async () => {
    const world = await seeded();
    const sub = subgraphOf(world);
    const ids = Array.from({ length: 501 }, (_, i) => `id${i}`);
    await expect(
      inbox.setNotificationsRead(sub, as(ALICE), {
        workspaceId: "w1",
        ids,
        read: true,
      }),
    ).rejects.toMatchObject({ extensions: { code: "LIMIT_EXCEEDED" } });
    await expect(
      inbox.snoozeNotifications(sub, as(ALICE), {
        workspaceId: "w1",
        ids: ["x"],
        until: new Date(world.clock.nowMs() - 1000),
      }),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });

  // AC 11-13
  it("hides a snoozed item until its time, then returns it unread at the top", async () => {
    const world = await seeded();
    const sub = subgraphOf(world);
    await world.deliver(assign(world, "t1", ALICE));
    const [row] = await world.rows();
    await inbox.setNotificationsRead(sub, as(ALICE), {
      workspaceId: "w1",
      ids: [row.id],
      read: true,
    });
    const hour = 60 * 60 * 1000;
    await inbox.snoozeNotifications(sub, as(ALICE), {
      workspaceId: "w1",
      ids: [row.id],
      until: new Date(world.clock.nowMs() + hour),
    });
    world.clock.advance(hour / 2);
    await world.deliver(comment(world, "t1", "c1", "newer"));
    const list = () =>
      inbox.inbox(sub, as(ALICE), { workspaceId: "w1", first: 10 });
    expect((await list()).rows.map((r) => r.type)).toEqual(["COMMENTED"]);
    expect(await inbox.count(sub, as(ALICE), "w1")).toMatchObject({
      unread: 1,
    });
    const shown = await inbox.inbox(sub, as(ALICE), {
      workspaceId: "w1",
      first: 10,
      filter: { includeRead: true, includeSnoozed: true },
    });
    expect(shown.rows.map((r) => r.type)).toEqual(["ASSIGNED", "COMMENTED"]);
    expect(shown.rows[0].snoozedUntil).not.toBeNull();
    world.clock.advance(hour);
    const woken = await list();
    expect(woken.rows.map((r) => r.type)).toEqual(["ASSIGNED", "COMMENTED"]);
    expect(woken.rows[0].readAt).toBeNull();
    expect(await inbox.count(sub, as(ALICE), "w1")).toMatchObject({
      unread: 2,
    });
    await inbox.snoozeNotifications(sub, as(ALICE), {
      workspaceId: "w1",
      ids: [row.id],
      until: null,
    });
  });

  // AC 11-14
  it("deletes read and unread items of completed and canceled tickets only, for good", async () => {
    const world = await seeded();
    await world.deliver(
      world.docs.initTicket("t2", "p1"),
      world.docs.assignNumber("t2", 2),
      world.docs.initTicket("t3", "p1"),
      world.docs.assignNumber("t3", 3),
      world.docs.initTicket("t4", "p1"),
      world.docs.assignNumber("t4", 4),
    );
    const assigns = ["t1", "t2", "t3", "t4"].map((id) =>
      assign(world, id, ALICE),
    );
    await world.deliver(...assigns);
    await world.deliver(
      world.docs.ticketOp("t1", "SET_STATUS", (s) => (s.statusId = "done"), {
        signer: bob,
      }),
      world.docs.ticketOp(
        "t2",
        "SET_STATUS",
        (s) => (s.statusId = "canceled"),
        { signer: bob },
      ),
      world.docs.ticketOp(
        "t3",
        "SET_STATUS",
        (s) => (s.statusId = "progress"),
        { signer: bob },
      ),
    );
    const sub = subgraphOf(world);
    const before = await world.rows();
    const read = before.find(
      (r) => r.ticket_id === "t1" && r.type === "assigned",
    )!;
    await inbox.setNotificationsRead(sub, as(ALICE), {
      workspaceId: "w1",
      ids: [read.id],
      read: true,
    });
    await inbox.deleteNotificationsWhere(sub, as(ALICE), {
      workspaceId: "w1",
      kind: "COMPLETED_TICKETS",
    });
    await world.deliver(...assigns);
    const page = await inbox.inbox(sub, as(ALICE), {
      workspaceId: "w1",
      first: 50,
    });
    expect(
      [...new Set(page.rows.map((r) => r.ticketId))].sort((a, b) =>
        String(a).localeCompare(String(b)),
      ),
    ).toEqual(["t3", "t4"]);
    const removed = (await world.rows()).filter((r) => r.deleted_at !== null);
    expect(new Set(removed.map((r) => r.ticket_id))).toEqual(
      new Set(["t1", "t2"]),
    );
    expect(await world.rows()).toHaveLength(before.length);
  });

  it("marks all read and deletes all read", async () => {
    const world = await seeded();
    const sub = subgraphOf(world);
    await world.deliver(
      assign(world, "t1", ALICE),
      comment(world, "t1", "c1", "x"),
    );
    expect(
      await inbox.markAllNotificationsRead(sub, as(ALICE), {
        workspaceId: "w1",
      }),
    ).toBe(2);
    expect(
      await inbox.deleteNotificationsWhere(sub, as(ALICE), {
        workspaceId: "w1",
        kind: "READ",
      }),
    ).toBe(2);
    expect(
      (await inbox.inbox(sub, as(ALICE), { workspaceId: "w1", first: 10 }))
        .rows,
    ).toEqual([]);
  });

  it("filters by type and by read state", async () => {
    const world = await seeded();
    const sub = subgraphOf(world);
    await world.deliver(
      assign(world, "t1", ALICE),
      comment(world, "t1", "c1", "x"),
    );
    const [first] = await world.rows();
    await inbox.setNotificationsRead(sub, as(ALICE), {
      workspaceId: "w1",
      ids: [first.id],
      read: true,
    });
    const list = (filter: object) =>
      inbox.inbox(sub, as(ALICE), {
        workspaceId: "w1",
        first: 10,
        filter: { includeRead: true, includeSnoozed: false, ...filter },
      });
    expect((await list({ types: ["COMMENTED"] })).rows).toHaveLength(1);
    expect((await list({ includeRead: false })).rows).toHaveLength(1);
    expect((await list({ projectIds: ["other"] })).rows).toHaveLength(0);
  });
});

describe("setAutoWatch", () => {
  const AT = "2026-01-01T00:00:00.000Z";
  type RealWorkspace = ReturnType<typeof Workspace.utils.createDocument>;
  const bot = { address: BOT_ADDRESS, appKey: BOT_KEY };

  /** A workspace document built by the real reducer, holding BOB with no auto-watch choice. */
  function realWorkspace(id: string, autoWatch: boolean): RealWorkspace {
    let doc = Workspace.reducer(
      Workspace.utils.createDocument(),
      Workspace.actions.initWorkspace({
        name: id,
        slug: id,
        switchboard: { ...bot, url: null },
        rosters: ROSTERS,
        settings: { autoWatch },
        at: AT,
      }),
    );
    for (const [address, handle] of [
      [ALICE, "alice"],
      [BOB, "bob"],
    ])
      doc = Workspace.reducer(
        doc,
        signedBy(
          Workspace.actions.upsertMemberProfile({
            profile: profile(address, handle),
            at: AT,
          }),
          bot.address,
          bot.appKey,
        ),
      );
    doc.header.id = id;
    return doc;
  }

  /** The members roster as the bot's `ADD_MEMBER` operations leave it: the only ones roles read (14 §4). */
  const botRosters = (addresses: string[]) => ({
    getOperations: (rosterId: string) =>
      Promise.resolve({
        results:
          rosterId === ROSTERS.members
            ? addresses.map((address) => ({
                timestampUtcMs: AT,
                action: {
                  type: "ADD_MEMBER",
                  input: { address },
                  context: {
                    signer: {
                      user: { address: bot.address },
                      app: { key: bot.appKey },
                    },
                  },
                },
              }))
            : [],
        nextCursor: null,
      }),
  });

  /** A write client that runs the real workspace reducer on the document it names and tells the notifier. */
  function writes(
    world: InboxWorld,
    held: Map<string, RealWorkspace>,
    written: { documentId: string; type: string }[],
  ) {
    return {
      read: {
        get: (id: string) =>
          Promise.resolve(
            held.has(id)
              ? { header: held.get(id)!.header, state: held.get(id)!.state }
              : world.read(id),
          ),
      },
      write: {
        execute: async (
          documentId: string,
          _branch: string,
          actions: { type: string }[],
        ) => {
          for (const action of actions) {
            written.push({ documentId, type: action.type });
            const doc = Workspace.reducer(
              held.get(documentId)!,
              signedBy(action as never, bot.address, bot.appKey),
            );
            held.set(documentId, doc);
            const operations = doc.operations.global;
            await world.engine.onOperations([
              {
                operation: operations.at(-1)!,
                context: {
                  documentId,
                  documentType: "ticket-landia/workspace",
                  scope: "global",
                  branch: "main",
                  ordinal: operations.length,
                  resultingState: JSON.stringify({ global: doc.state.global }),
                },
              },
            ]);
          }
          return {
            readable: Promise.resolve({
              job: { result: { actions: [{ kind: "applied" }] } },
            }),
          };
        },
      },
    };
  }

  const autoWatchOf = (doc: RealWorkspace, address: string) =>
    doc.state.global.members.find((m) => m.address === address)?.autoWatch;

  // AC 11-4
  it("makes a commenter a watcher once Auto-watch is Always, in that workspace only", async () => {
    const world = await seeded({ autoWatch: false });
    const held = new Map([
      ["w1", realWorkspace("w1", false)],
      ["w2", realWorkspace("w2", false)],
    ]);
    const written: { documentId: string; type: string }[] = [];
    const sub = subgraphOf(world, {
      adminContext: (request: { user: { address: string } }) => ({
        caller: request.user.address,
        clients: writes(world, held, written),
        botRead: botRosters([ALICE, BOB]),
        now: () => new Date(world.clock.nowMs()),
        ids: { action: <A>(a: A) => a },
      }),
    } as never);
    await world.deliver(comment(world, "t1", "c1", "first"));
    await world.deliver(
      world.docs.ticketOp(
        "t1",
        "ADD_COMMENT",
        (s) =>
          (s.comments as unknown[]).push({
            id: "c2",
            body: "x",
            deletedAt: null,
            internal: false,
            parentId: null,
            author: { address: ALICE, appKey: "did:key:alice" },
            reactions: [],
          }),
        {
          input: { id: "c2", body: "x", internal: false },
          signer: { address: ALICE, appKey: "did:key:alice" },
        },
      ),
    );
    expect((await world.rows()).filter((r) => r.address === BOB)).toEqual([]);
    await inbox.setAutoWatch(sub, as(BOB), {
      workspaceId: "w1",
      autoWatch: true,
    });
    expect(written).toEqual([
      { documentId: "w1", type: "UPSERT_MEMBER_PROFILE" },
    ]);
    expect(autoWatchOf(held.get("w1")!, BOB)).toBe(true);
    expect(autoWatchOf(held.get("w2")!, BOB)).toBeNull();
    world.clock.advance(60 * 1000);
    await world.deliver(comment(world, "t1", "c3", "again"));
    await world.deliver(
      world.docs.ticketOp(
        "t1",
        "ADD_COMMENT",
        (s) =>
          (s.comments as unknown[]).push({
            id: "c4",
            body: "y",
            deletedAt: null,
            internal: false,
            parentId: null,
            author: { address: ALICE, appKey: "did:key:alice" },
            reactions: [],
          }),
        {
          input: { id: "c4", body: "y", internal: false },
          signer: { address: ALICE, appKey: "did:key:alice" },
        },
      ),
    );
    expect(
      (await world.rows()).filter((r) => r.address === BOB).map((r) => r.type),
    ).toEqual(["commented"]);
  });

  // AC 11-4
  it("keeps auto-watch out of the account's preferences", async () => {
    const { preferenceRule } =
      await import("../../document-models/account/v1/preferences.js");
    for (const key of [
      "autoWatch",
      "notifications.autoWatch",
      "notifications.desktop.autoWatch",
    ])
      expect(preferenceRule(key), key).toBeUndefined();
  });

  it("refuses a caller who isn't a member", async () => {
    const world = await seeded();
    const sub = subgraphOf(world, {
      adminContext: () => ({
        caller: "0xdead",
        clients: {
          read: { get: (id: string) => Promise.resolve(world.read(id)) },
        },
      }),
    } as never);
    await expect(
      inbox.setAutoWatch(sub, as("0xdead"), {
        workspaceId: "w1",
        autoWatch: true,
      }),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

describe("inboxItem", () => {
  it("returns one of the caller's own items by id, and null for anyone else's, an unknown id or a deleted ticket", async () => {
    const world = await seeded();
    await world.deliver(assign(world, "t1", ALICE));
    const sub = subgraphOf(world);
    const [{ id }] = (await world.rows()).filter((r) => r.address === ALICE);
    const get = (who: string, item: string) =>
      inbox.inboxItem(sub, as(who), { workspaceId: "w1", id: item });
    expect(await get(ALICE, id)).toMatchObject({
      id,
      type: "ASSIGNED",
      ticketKey: "TL-1",
    });
    expect(await get(BOB, id)).toBeNull();
    expect(await get(ALICE, "nope")).toBeNull();
    await world.deliver(world.docs.deleteTicket("t1"));
    expect(await get(ALICE, id)).toBeNull();
  });
});

describe("the notifier's status", () => {
  it("shows admins the jobs it failed on and lets them retry, and refuses everyone else", async () => {
    const world = await seeded();
    vi.spyOn(world.engine.access, "project").mockRejectedValueOnce(
      new Error("store down"),
    );
    await world.deliver(assign(world, "t1", ALICE));
    expect(await world.rows()).toEqual([]);
    const sub = subgraphOf(world);
    expect(await inbox.status(sub, as(ALICE), "w1")).toMatchObject({
      paused: true,
      count: 1,
      error: "store down",
    });
    expect(await inbox.status(sub, as(BOB), "w1")).toBeNull();
    await expect(inbox.retry(sub, as(BOB), "w1")).rejects.toMatchObject({
      extensions: { code: "FORBIDDEN" },
    });
    expect(await inbox.retry(sub, as(ALICE), "w1")).toBe(1);
    expect((await world.rows()).map((r) => [r.address, r.type])).toEqual([
      [ALICE, "assigned"],
    ]);
    expect(await inbox.status(sub, as(ALICE), "w1")).toMatchObject({
      paused: false,
      count: 0,
    });
  });
});

describe("the sync watch", () => {
  const HOUR = 60 * 60 * 1000;

  /** A sync manager whose one remote holds dead letters for two documents over two pages. */
  const manager = () => {
    const pages: Record<
      string,
      { results: { documentId: string }[]; nextCursor?: string }
    > = {
      "": { results: [{ documentId: "t1" }], nextCursor: "2" },
      "2": { results: [{ documentId: "t2" }, { documentId: "t1" }] },
    };
    return {
      list: () => [{ meta: { name: "remote-a" } }],
      listDeadLetters: (_remote: string, cursor = "") =>
        Promise.resolve(pages[cursor]),
    };
  };

  // AC 11-26
  it("lists the documents with a dead letter, whether the sync manager is there at setup or later", async () => {
    const subgraph = { syncManager: undefined } as {
      syncManager: unknown;
    };
    inbox.watchSync(subgraph as unknown as TicketLandiaSubgraph);
    expect(await stuckDocuments()).toEqual([]);
    subgraph.syncManager = manager();
    expect(await stuckDocuments()).toEqual([
      { documentId: "t1" },
      { documentId: "t2" },
    ]);
  });

  // AC 11-26
  it("tells the owner of a workspace once a dead letter has stood for over an hour", async () => {
    const world = await seeded();
    inbox.watchSync({
      syncManager: manager(),
    } as unknown as TicketLandiaSubgraph);
    await world.engine.syncWatch(await stuckDocuments());
    expect(await world.rows()).toEqual([]);
    world.clock.advance(2 * HOUR);
    await world.engine.syncWatch(await stuckDocuments());
    const rows = await world.rows();
    expect(rows.map((r) => [r.address, r.type, r.ticket_id])).toEqual([
      [ALICE, "sync_stuck", "t1"],
    ]);
  });
});

describe("inboxChanged", () => {
  it("pushes the count when the caller's rows change, one subscription per connection", async () => {
    const world = await seeded();
    const sub = subgraphOf(world);
    const request = { ...as(ALICE), headers: {} };
    const stream = inbox.changed(sub, request, "w1");
    const next = stream.next();
    await new Promise((r) => setTimeout(r, 50));
    await world.deliver(assign(world, "t1", ALICE));
    const event = await next;
    expect(event.value).toMatchObject({ inboxChanged: { unread: 1 } });
    await expect(
      inbox.changed(sub, request, "w1").next(),
    ).rejects.toMatchObject({
      extensions: { code: "LIMIT_EXCEEDED" },
    });
    await stream.return?.(undefined);
    const again = inbox.changed(sub, request, "w1");
    const pending = again.next();
    await again.return?.(undefined);
    await pending;
  });
});

describe("the notifier's query builder", () => {
  it("reads through the namespace", async () => {
    const world = await seeded();
    expect(
      await Notifier.query("", world.db)
        .selectFrom("notifications")
        .selectAll()
        .execute(),
    ).toEqual([]);
  });
});
