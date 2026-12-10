import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { up as upGateway } from "../../processors/agent-gateway/migrations.js";
import { up as upGithub } from "../../processors/github-sync/migrations.js";
import { up as upNotifier } from "../../processors/notifier/migrations.js";
import { up as upSharing } from "../../processors/sharing/migrations.js";

type Row = Record<string, unknown>;
const loose = (handle: unknown) => handle as Kysely<Record<string, Row>>;

type Handle = Awaited<
  ReturnType<ReturnType<typeof createTestRelationalDb>["createNamespace"]>
>;
const dbs = vi.hoisted((): Record<string, unknown> => ({}));

vi.mock("../../processors/agent-gateway/index.js", async () => ({
  gateway: async () => ({ db: dbs.gateway }),
  movesWithWorkspace: (
    await import("../../processors/agent-gateway/external-refs.js")
  ).movesWithWorkspace,
}));
vi.mock("../../processors/github-sync/index.js", () => ({
  githubSync: async () => ({ tables: { db: dbs.github } }),
}));
vi.mock("../../processors/notifier/index.js", () => ({
  notifierDb: () => dbs.notifier,
}));
vi.mock("../../processors/sharing/index.js", () => ({
  sharing: async () => dbs.sharing,
}));

const { exportAll, exportChunk, importChunk, TRANSFER_TABLES } =
  await import("../../subgraphs/issueyard/move-transfer.js");

const WORKSPACE = "ws-1";
const AT = new Date("2026-12-01T10:00:00.000Z");
let source: ReturnType<typeof createTestRelationalDb>;
let target: ReturnType<typeof createTestRelationalDb>;

async function open(db: ReturnType<typeof createTestRelationalDb>) {
  const handles: Record<string, Handle> = {};
  for (const [name, up] of [
    ["gateway", upGateway],
    ["github", upGithub],
    ["notifier", upNotifier],
    ["sharing", upSharing],
  ] as const) {
    handles[name] = await db.createNamespace(name);
    await up(handles[name] as never);
  }
  return handles;
}

async function seed(handles: Record<string, Handle>) {
  const db = (name: string) => loose(handles[name]);
  for (let n = 0; n < 40; n += 1) {
    const workspace_id = n < 30 ? WORKSPACE : "ws-other";
    const id = `row-${String(n).padStart(3, "0")}`;
    await db("gateway")
      .insertInto("agent_calls")
      .values({
        id,
        workspace_id,
        agent_id: "agent-1",
        tool: "create_issue",
        label: null,
        operation_ids: JSON.stringify(["op-1", "op-2"]),
        at: AT,
      })
      .execute();
    await db("sharing")
      .insertInto("invites")
      .values({
        id,
        workspace_id,
        token_hash: `hash-${id}`,
        role: "MEMBER",
        project_ids: JSON.stringify(["p1"]),
        expires_at: AT,
        max_uses: 1,
        uses: 0,
        created_by: "0xa",
        created_at: AT,
      })
      .execute();
    await db("notifier")
      .insertInto("notifications")
      .values({
        id,
        workspace_id,
        drive_id: "drive-1",
        address: "0xa",
        type: "MENTION",
        actor_kind: "HUMAN",
        source_operation_id: `source-${id}`,
        payload: JSON.stringify({ text: "x".repeat(2_000) }),
        created_at: AT,
      })
      .execute();
    await db("github")
      .insertInto("attachment_links")
      .values({
        id,
        workspace_id,
        document_id: "t1",
        attachment_ref: "ref",
        markdown: "![a](b)",
      })
      .execute();
    await db("gateway")
      .insertInto("agent_external_refs")
      .values({
        workspace_id,
        external_ref: `vetra-code:T-${n}`,
        issue_id: `issue-${id}`,
        project_id: "p1",
        agent_id: "agent-1",
        state: n % 10 === 9 ? "pending" : "final",
        prepare_id: `prep-${id}`,
        origin_json: JSON.stringify({ url: `https://example.test/T-${n}` }),
        created_at: AT,
      })
      .execute();
    if (n % 10 === 9)
      await db("gateway")
        .insertInto("prepared_writes")
        .values({
          prepare_id: `prep-${id}`,
          workspace_id,
          agent_app_key: "key",
          expires_at: AT,
          items: "[]",
          heads: "{}",
          // T-9, the last ref in key order, has a batch never committed;
          // the others' INIT_ISSUE outcome is unknown.
          committed_at: n === 9 ? null : AT,
        })
        .execute();
  }
}

const sorted = (refs: unknown[]) =>
  refs.map(String).sort((a, b) => a.localeCompare(b));

/** The same ref in another workspace, which doesn't move with this one. */
async function seedOtherRef(handles: Record<string, Handle>) {
  await loose(handles.gateway)
    .insertInto("agent_external_refs")
    .values({
      workspace_id: "ws-other",
      external_ref: "vetra-code:T-0",
      issue_id: "issue-other",
      project_id: "p9",
      agent_id: "agent-1",
      state: "final",
      prepare_id: null,
      origin_json: null,
      created_at: AT,
    })
    .execute();
}

/** The refs of the workspace that move: final ones and committed batches'. */
const MOVED_REFS = sorted(
  Array.from({ length: 30 }, (_, n) => `vetra-code:T-${n}`).filter(
    (ref) => ref !== "vetra-code:T-9",
  ),
);

let from: Record<string, Handle>;
let to: Record<string, Handle>;

beforeAll(async () => {
  source = createTestRelationalDb();
  target = createTestRelationalDb();
  from = await open(source);
  to = await open(target);
  await seed(from);
  await seedOtherRef(from);
  await seedOtherRef(to);
});

afterAll(async () => {
  await source.destroy();
  await target.destroy();
});

async function transfer(maxBytes: number) {
  let chunks = 0;
  let added = 0;
  for await (const chunk of exportAll(WORKSPACE, maxBytes)) {
    Object.assign(dbs, {
      gateway: to.gateway,
      github: to.github,
      notifier: to.notifier,
      sharing: to.sharing,
    });
    added += await importChunk(chunk.table, WORKSPACE, chunk.rows);
    Object.assign(dbs, {
      gateway: from.gateway,
      github: from.github,
      notifier: from.notifier,
      sharing: from.sharing,
    });
    chunks += 1;
  }
  return { chunks, added };
}

describe("the tables the move copies", () => {
  // AC 02-11
  it("moves every row of the workspace in chunks under the limit, once, and none of another workspace", async () => {
    Object.assign(dbs, {
      gateway: from.gateway,
      github: from.github,
      notifier: from.notifier,
      sharing: from.sharing,
    });
    const limit = 20_000;
    for await (const chunk of exportAll(WORKSPACE, limit))
      expect(Buffer.byteLength(JSON.stringify(chunk.rows))).toBeLessThanOrEqual(
        limit,
      );
    const { chunks } = await transfer(limit);
    expect(chunks).toBeGreaterThan(TRANSFER_TABLES.length);
    expect(await transfer(limit)).toEqual({ chunks, added: 0 });
    for (const [name, table] of [
      ["gateway", "agent_calls"],
      ["sharing", "invites"],
      ["notifier", "notifications"],
      ["github", "attachment_links"],
    ] as const) {
      const rows = await loose(to[name])
        .selectFrom(table)
        .select(["id", "workspace_id"])
        .execute();
      expect(rows).toHaveLength(30);
      expect(rows.every((r) => r.workspace_id === WORKSPACE)).toBe(true);
    }
    // Refs are keyed by (workspace_id, external_ref) and arrive final.
    const refs = await loose(to.gateway)
      .selectFrom("agent_external_refs")
      .selectAll()
      .where("workspace_id", "=", WORKSPACE)
      .execute();
    expect(sorted(refs.map((r) => r.external_ref))).toEqual(MOVED_REFS);
    expect(refs.every((r) => r.state === "final")).toBe(true);
    const ref = refs.find((r) => r.external_ref === "vetra-code:T-0");
    expect(ref?.issue_id).toBe("issue-row-000");
    expect(ref?.origin_json).toEqual({ url: "https://example.test/T-0" });
    // The other workspace's row with the same ref is still its own, and alone.
    const other = await loose(to.gateway)
      .selectFrom("agent_external_refs")
      .select("issue_id")
      .where("workspace_id", "=", "ws-other")
      .execute();
    expect(other).toEqual([{ issue_id: "issue-other" }]);
    const note = await loose(to.notifier)
      .selectFrom("notifications")
      .select("payload")
      .where("id", "=", "row-000")
      .executeTakeFirstOrThrow();
    expect((note.payload as { text: string }).text).toHaveLength(2_000);
    const invite = await loose(to.sharing)
      .selectFrom("invites")
      .select("project_ids")
      .where("id", "=", "row-000")
      .executeTakeFirstOrThrow();
    expect(invite.project_ids).toEqual(["p1"]);
  });

  it("refuses a row of another workspace", async () => {
    Object.assign(dbs, { sharing: to.sharing });
    await expect(
      importChunk("invites", WORKSPACE, [
        { id: "x", workspace_id: "ws-other" },
      ]),
    ).rejects.toThrow();
  });

  it("pages external refs by their key, each once", async () => {
    Object.assign(dbs, { gateway: from.gateway });
    const sent: string[] = [];
    let chunks = 0;
    let cursor: string | null = null;
    do {
      const chunk = await exportChunk(
        "agent_external_refs",
        WORKSPACE,
        cursor,
        1_000,
      );
      // The last page says there's no more, so no page comes back empty.
      expect(chunk.rows.length).toBeGreaterThan(0);
      sent.push(...chunk.rows.map((row) => String(row.external_ref)));
      chunks += 1;
      cursor = chunk.next;
    } while (cursor);
    expect(chunks).toBeGreaterThan(1);
    expect(sorted(sent)).toEqual(MOVED_REFS);
  });

  it("refuses a pending external ref", async () => {
    Object.assign(dbs, { gateway: to.gateway });
    const row = {
      workspace_id: WORKSPACE,
      external_ref: "vetra-code:T-pending",
      issue_id: "issue-x",
      project_id: "p1",
      agent_id: "agent-1",
      state: "pending",
      prepare_id: null,
      origin_json: null,
      created_at: AT,
    };
    await expect(
      importChunk("agent_external_refs", WORKSPACE, [row]),
    ).rejects.toThrow("doesn't move");
    expect(
      await importChunk("agent_external_refs", WORKSPACE, [
        { ...row, state: "final" },
      ]),
    ).toBe(1);
  });

  it("sends a row larger than the limit alone", async () => {
    Object.assign(dbs, { notifier: from.notifier });
    const chunk = await exportChunk("notifications", WORKSPACE, null, 100);
    expect(chunk.rows).toHaveLength(1);
    expect(chunk.next).toBe("row-000");
  });
});
