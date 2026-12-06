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

vi.mock("../../processors/agent-gateway/index.js", () => ({
  gateway: async () => ({ db: dbs.gateway }),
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
  await import("../../subgraphs/ticket-landia/move-transfer.js");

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
        tool: "create_ticket",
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
  }
}

let from: Record<string, Handle>;
let to: Record<string, Handle>;

beforeAll(async () => {
  source = createTestRelationalDb();
  target = createTestRelationalDb();
  from = await open(source);
  to = await open(target);
  await seed(from);
});

afterAll(async () => {
  await source.destroy();
  await target.destroy();
});

async function transfer(maxBytes: number) {
  let chunks = 0;
  for await (const chunk of exportAll(WORKSPACE, maxBytes)) {
    Object.assign(dbs, {
      gateway: to.gateway,
      github: to.github,
      notifier: to.notifier,
      sharing: to.sharing,
    });
    await importChunk(chunk.table, WORKSPACE, chunk.rows);
    Object.assign(dbs, {
      gateway: from.gateway,
      github: from.github,
      notifier: from.notifier,
      sharing: from.sharing,
    });
    chunks += 1;
  }
  return chunks;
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
    const chunks = await transfer(limit);
    expect(chunks).toBeGreaterThan(TRANSFER_TABLES.length);
    expect(await transfer(limit)).toBe(chunks);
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

  it("sends a row larger than the limit alone", async () => {
    Object.assign(dbs, { notifier: from.notifier });
    const chunk = await exportChunk("notifications", WORKSPACE, null, 100);
    expect(chunk.rows).toHaveLength(1);
    expect(chunk.next).toBe("row-000");
  });
});
