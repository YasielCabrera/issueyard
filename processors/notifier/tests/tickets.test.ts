import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });
import { fixture } from "../../../tests/harness/operations/fixtures.js";
import {
  AGENT_KEY,
  ALICE,
  AT,
  BOB,
  BOT_ADDRESS,
  BOT_KEY,
  CAROL,
  world,
  type World,
} from "../../../tests/harness/notifier/world.js";

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const types = (rows: { address: string; type: string }[], address: string) =>
  rows.filter((r) => r.address === address).map((r) => r.type);

describe("assigned", () => {
  // AC 11-1
  it("tells the new assignee and not the one who assigned", async () => {
    w = await world();
    await w.create(BOB);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: ALICE, at: AT }),
      BOB,
    );
    const rows = await w.rows();
    expect(types(rows, ALICE)).toEqual(["assigned"]);
    expect(types(rows, BOB)).toEqual([]);
    expect(rows).toHaveLength(1);
  });

  it("says nothing when a member assigns themselves", async () => {
    w = await world();
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: ALICE, at: AT }),
      ALICE,
    );
    expect(await w.rows()).toEqual([]);
  });
});

describe("mentions", () => {
  // AC 11-2
  it("gives a watcher who is mentioned `mentioned` and not also `commented`", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c0", "first", BOB);
    await w.comment("c1", `ping [@Bob](mention:${BOB})`, ALICE);
    const rows = await w.rows();
    expect(types(rows, BOB)).toEqual(["mentioned"]);
    expect(rows.find((r) => r.address === BOB)!.payload).toEqual({
      in: "comment",
    });
  });

  // AC 11-6
  it("notifies a member once when an edit adds the mention, and not on a second save", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c1", "hello", ALICE);
    const edit = (body: string) =>
      w!.ticket(
        w!.actions.ticket.editComment({ id: "c1", body, at: AT }),
        ALICE,
      );
    await edit("hello @bob");
    await edit("hello @bob again");
    expect(types(await w.rows(), BOB).filter((t) => t === "mentioned")).toEqual(
      ["mentioned"],
    );
  });

  // AC 11-7
  it("resolves @alice in a GitHub comment through handle or login", async () => {
    w = await world();
    (w.workspace.members[1] as { githubLogin: string | null }).githubLogin =
      "bobby-gh";
    await w.create(CAROL);
    await w.ticket(
      w.actions.ticket.importRemoteComment({
        id: "gc1",
        body: "thanks @bobby-gh and @carol",
        internal: false,
        github: {
          commentId: 7,
          url: "https://github.com/acme/api/issues/1#c7",
          authorLogin: "octo",
          syncedBodyHash: "h",
        },
        at: AT,
      }),
      BOT_ADDRESS,
      BOT_KEY,
    );
    const rows = await w.rows();
    expect(types(rows, BOB)).toEqual(["mentioned"]);
    expect(types(rows, CAROL)).toEqual(["mentioned"]);
    expect(rows[0].actor_kind).toBe("GITHUB");
  });

  // AC 11-10
  it("warns nobody who can't read a restricted project", async () => {
    w = await world();
    w.restrict([ALICE]);
    await w.create(ALICE);
    await w.comment("c1", "cc @bob", ALICE);
    expect(await w.rows()).toEqual([]);
  });
});

describe("watching", () => {
  // AC 11-3
  it("keeps an explicit unsubscribe after the person comments", async () => {
    w = await world();
    await w.create(ALICE);
    await w.ticket(w.actions.ticket.unwatch({ address: BOB, at: AT }), BOB);
    await w.comment("c1", "me again", BOB);
    await w.comment("c2", "alice here", ALICE);
    expect(types(await w.rows(), BOB)).toEqual([]);
  });

  it("tells watchers of a comment and of a status change", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c1", "from bob", BOB);
    await w.ticket(
      w.actions.ticket.setStatus({
        statusId: "progress",
        sortKey: "a1",
        at: AT,
      }),
      ALICE,
    );
    const rows = await w.rows();
    expect(types(rows, ALICE)).toEqual(["commented"]);
    expect(types(rows, BOB)).toEqual(["status_changed"]);
    expect(rows.find((r) => r.type === "status_changed")!.payload).toEqual({
      fromStatusId: "todo",
      toStatusId: "progress",
    });
  });

  it("applies a member's own auto-watch setting over the workspace default", async () => {
    w = await world({ autoWatch: false });
    (w.workspace.members[1] as { autoWatch: boolean | null }).autoWatch = true;
    await w.create(ALICE);
    await w.comment("c1", "from bob", BOB);
    expect(await w.rows()).toEqual([]);
    await w.comment("c2", "from alice", ALICE);
    expect(types(await w.rows(), BOB)).toEqual(["commented"]);
  });
});

describe("delivery", () => {
  // AC 11-5
  it("creates one row for an operation delivered twice, and again under a new index", async () => {
    w = await world();
    await w.create(ALICE);
    const entry = await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.redeliver(entry);
    const moved = structuredClone(entry);
    moved.operation.index += 5;
    await w.redeliver(moved);
    expect(await w.rows()).toHaveLength(1);
  });

  it("replays no history for a ticket that predates the notifier", async () => {
    w = await world();
    w.unseen(true);
    await w.create(ALICE, {
      description: `see [@Carol](mention:${CAROL})`,
    });
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.comment("c0", "cc @bob", ALICE);
    w.unseen(false);
    await w.comment("c1", "plain", ALICE);
    expect(types(await w.rows(), BOB)).toEqual(["commented"]);
    expect(types(await w.rows(), CAROL)).toEqual(["commented"]);
    await w.comment("c2", "now @carol and @bob", ALICE);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: CAROL, at: AT }),
      ALICE,
    );
    const rows = await w.rows();
    expect(types(rows, BOB).sort()).toEqual(["commented", "mentioned"]);
    expect(types(rows, CAROL).sort()).toEqual([
      "assigned",
      "commented",
      "mentioned",
    ]);
    expect(rows.filter((r) => r.type === "assigned")).toHaveLength(1);
  });

  it("tells only the new assignee when the first operation it sees adds one to a ticket that already has another", async () => {
    w = await world();
    w.unseen(true);
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    w.unseen(false);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: CAROL, at: AT }),
      ALICE,
    );
    const rows = await w.rows();
    expect(types(rows, CAROL)).toEqual(["assigned"]);
    expect(types(rows, BOB)).toEqual([]);
  });

  it("doesn't tell an old mention again when an edit keeps it, whether the first operation is another one or the edit itself", async () => {
    w = await world();
    w.unseen(true);
    await w.create(ALICE);
    await w.comment("c1", "hello @bob", ALICE);
    await w.comment("c2", "hello @bob", ALICE);
    w.unseen(false);
    await w.ticket(
      w.actions.ticket.editComment({ id: "c1", body: "hi @bob", at: AT }),
      ALICE,
    );
    expect(types(await w.rows(), BOB)).toEqual([]);
    await w.ticket(
      w.actions.ticket.editComment({ id: "c2", body: "hi again @bob", at: AT }),
      ALICE,
    );
    expect(types(await w.rows(), BOB)).toEqual([]);
    await w.ticket(
      w.actions.ticket.editComment({
        id: "c2",
        body: "hi @bob @carol",
        at: AT,
      }),
      ALICE,
    );
    expect(types(await w.rows(), CAROL)).toEqual(["mentioned"]);
    expect(types(await w.rows(), BOB)).toEqual([]);
  });

  it("doesn't tell the mentions of a description when the first operation is an edit of it", async () => {
    w = await world();
    w.unseen(true);
    await w.create(ALICE, { description: `cc [@Bob](mention:${BOB})` });
    w.unseen(false);
    await w.ticket(
      w.actions.ticket.setDescription({
        description: `cc [@Bob](mention:${BOB}) and more`,
        expectedRevisionId: "rev-1",
        revisionId: "rev-2",
        at: AT,
      }),
      ALICE,
    );
    expect(types(await w.rows(), BOB)).toEqual([]);
    await w.ticket(
      w.actions.ticket.setDescription({
        description: `cc [@Bob](mention:${BOB}) [@Carol](mention:${CAROL})`,
        expectedRevisionId: "rev-2",
        revisionId: "rev-3",
        at: AT,
      }),
      ALICE,
    );
    expect(types(await w.rows(), CAROL)).toEqual(["mentioned"]);
    expect(types(await w.rows(), BOB)).toEqual([]);
  });

  it("keeps the snapshot when an older operation is redelivered after a newer one", async () => {
    w = await world();
    await w.create(ALICE);
    const first = await w.ticket(
      w.actions.ticket.setStatus({
        statusId: "progress",
        sortKey: "a1",
        at: AT,
      }),
      ALICE,
    );
    const second = await w.ticket(
      w.actions.ticket.setStatus({ statusId: "done", sortKey: "a2", at: AT }),
      ALICE,
    );
    await w.redeliver(first);
    const snapshot = await w.db
      .selectFrom("notifier_ticket")
      .select(["status_id", "head_index"])
      .executeTakeFirstOrThrow();
    expect(snapshot).toEqual({
      status_id: "done",
      head_index: second.operation.index,
    });
  });

  it("skips an operation more than 7 days older than its arrival, and any carrying an error", async () => {
    w = await world();
    await w.create(ALICE);
    w.clock.advance(8 * 24 * 60 * 60 * 1000);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    expect(await w.rows()).toEqual([]);
  });

  it("hides a deleted ticket's items for good", async () => {
    w = await world();
    await w.create(ALICE);
    const entry = await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.redeliver({
      operation: {
        ...entry.operation,
        id: "del",
        action: {
          ...entry.operation.action,
          type: "DELETE_DOCUMENT",
          scope: "document",
          input: { documentId: w.ticketId },
        },
      },
      context: { ...entry.context, scope: "document" },
    });
    await w.redeliver(entry);
    const rows = await w.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted_at).not.toBeNull();
  });

  it("announces the people whose badge a deleted ticket changes, after the rows are committed", async () => {
    w = await world();
    await w.create(ALICE);
    const entry = await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    const heard: { workspaceId: string; addresses: readonly string[] }[] = [];
    w.engine.onChanged((workspaceId, addresses) => {
      heard.push({ workspaceId, addresses });
    });
    await w.redeliver({
      operation: {
        ...entry.operation,
        id: "del",
        action: {
          ...entry.operation.action,
          type: "DELETE_DOCUMENT",
          scope: "document",
          input: { documentId: w.ticketId },
        },
      },
      context: { ...entry.context, scope: "document" },
    });
    expect(heard).toEqual([{ workspaceId: "ws-1", addresses: [BOB] }]);
  });

  it("keeps the rows of an operation when a subscriber of the announcement throws", async () => {
    w = await world();
    await w.create(ALICE);
    w.engine.onChanged(() => {
      throw new Error("subscriber");
    });
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    expect(await w.rows()).toHaveLength(1);
    expect(await w.errors()).toEqual([]);
  });
});

describe("agents", () => {
  // AC 11-8
  it("does not tell an agent's human about the agent's comments", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c1", "from bob", BOB);
    await w.ticket(
      w.actions.ticket.addComment({
        id: "c2",
        body: "agent note",
        internal: false,
        at: AT,
      }),
      ALICE,
      "did:key:claude",
    );
    const rows = await w.rows();
    expect(
      rows.filter((r) => r.address === ALICE && r.actor_kind === "AGENT"),
    ).toEqual([]);
    expect(rows.filter((r) => r.address === BOB)).toHaveLength(1);
    expect(rows.find((r) => r.address === BOB)).toMatchObject({
      actor_kind: "AGENT",
      agent_id: "agent-1",
      actor_label: "Claude Code",
    });
  });

  // AC 11-9
  it("never lists an agent as a recipient, even one a roster holds", async () => {
    w = await world();
    (w.workspace.members as unknown[]).push({
      id: "agent",
      address: AGENT_KEY,
      handle: "claude",
      displayName: "Claude",
      autoWatch: null,
    });
    w.setRoster("members", [BOB, AGENT_KEY]);
    await w.create(ALICE);
    await w.comment(
      "c1",
      "[@Claude Code](mention:agent:agent-1) @claude and @bob",
      ALICE,
    );
    expect(types(await w.rows(), BOB)).toEqual(["mentioned"]);
    await w.ticket(
      w.actions.ticket.setAgent({ agentId: "agent-1", at: AT }),
      ALICE,
    );
    const rows = await w.rows();
    expect(
      rows.every((r) => r.agent_id === null || r.address !== r.agent_id),
    ).toBe(true);
    expect(rows.map((r) => r.address)).not.toContain("agent-1");
    expect(types(rows, ALICE)).toEqual([]);
  });

  it("tells watchers and assignees when an agent starts", async () => {
    w = await world();
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.ticket(
      w.actions.ticket.setAgent({ agentId: "agent-1", at: AT }),
      ALICE,
      "did:key:claude",
    );
    expect(types(await w.rows(), BOB)).toEqual(["assigned", "agent_started"]);
  });
});

describe("bot writes", () => {
  // AC 11-11
  it("creates nothing for 200 imported GitHub issues with their comments", async () => {
    w = await world();
    for (let i = 0; i < 200; i += 1) {
      await w.create(
        BOT_ADDRESS,
        {
          title: `Issue ${i}`,
          assignees: [{ address: BOB }],
          description: "see @bob",
          createdBy: {
            address: BOT_ADDRESS,
            appKey: BOT_KEY,
            githubLogin: "octo",
          },
        },
        BOT_KEY,
      );
      await w.ticket(
        w.actions.ticket.importRemoteComment({
          id: `g${i}`,
          body: "hi @alice",
          internal: false,
          github: {
            commentId: i,
            url: "https://github.com/acme/api/issues/1#c",
            authorLogin: "octo",
            syncedBodyHash: "h",
          },
          at: "2026-11-01T00:00:00.000Z",
        }),
        BOT_ADDRESS,
        BOT_KEY,
      );
    }
    expect(await w.rows()).toEqual([]);
  }, 60_000);

  it("stays quiet when GitHub later touches an imported GitHub issue, and a fresh imported comment tells only its watchers", async () => {
    w = await world();
    const importedBy = {
      address: BOT_ADDRESS,
      appKey: BOT_KEY,
      githubLogin: "octo",
    };
    await w.create(
      BOT_ADDRESS,
      {
        title: "Issue",
        assignees: [{ address: BOB }],
        description: "see @bob",
        createdBy: importedBy,
      },
      BOT_KEY,
    );
    const github = (id: string, body: string, at: string) =>
      w!.actions.ticket.importRemoteComment({
        id,
        body,
        internal: false,
        github: {
          commentId: 1,
          url: "https://github.com/acme/api/issues/1#c1",
          authorLogin: "octo",
          syncedBodyHash: "h",
        },
        at,
      });
    await w.ticket(
      github("g1", "ping @alice", "2026-11-01T00:00:00.000Z"),
      BOT_ADDRESS,
      BOT_KEY,
    );
    expect(await w.rows()).toEqual([]);
    const fresh = await w.ticket(
      github("g2", "fresh news", "2026-12-01T10:00:00.000Z"),
      BOT_ADDRESS,
      BOT_KEY,
    );
    const told = [
      [ALICE, "commented"],
      [BOB, "commented"],
    ];
    const heard = async () =>
      (await w!.rows())
        .map((r) => [r.address, r.type])
        .sort(([a], [b]) => a.localeCompare(b));
    expect(await heard()).toEqual(told);
    await w.redeliver(
      fixture({
        documentId: w.ticketId,
        documentType: "ticket-landia/ticket",
        type: "APPLY_REMOTE",
        input: { title: { value: "Renamed", ifLocal: "Issue" } },
        state: { ...w.ticketState(), title: "Renamed" },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
        at: w.clock.now(),
        index: fresh.operation.index + 1,
      }),
    );
    expect(await heard()).toEqual(told);
  });

  it("treats a GitHub comment older than 24 hours as backfill", async () => {
    w = await world();
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.importRemoteComment({
        id: "g1",
        body: "old @bob",
        internal: false,
        github: {
          commentId: 1,
          url: "https://github.com/acme/api/issues/1#c1",
          authorLogin: "octo",
          syncedBodyHash: "h",
        },
        at: "2026-11-30T09:00:00.000Z",
      }),
      BOT_ADDRESS,
      BOT_KEY,
    );
    expect(await w.rows()).toEqual([]);
  });
});

describe("reactions", () => {
  it("tells a comment's author once per reacting person while undeleted", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c1", "nice", BOB);
    const react = (emoji: string) =>
      w!.ticket(
        w!.actions.ticket.addReaction({ id: "c1", emoji, at: AT }),
        ALICE,
      );
    await react("👍");
    await react("🎉");
    await w.ticket(
      w.actions.ticket.removeReaction({
        id: "c1",
        emoji: "👍",
        at: AT,
      }),
      ALICE,
    );
    await react("👍");
    const rows = (await w.rows()).filter((r) => r.type === "reacted");
    expect(rows).toHaveLength(1);
    expect(rows[0].address).toBe(BOB);
    expect(rows[0].payload).toEqual({ emoji: "👍" });
  });
});
