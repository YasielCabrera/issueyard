import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { up as upGateway } from "../../processors/agent-gateway/migrations.js";
import { up as upNotifier } from "../../processors/notifier/migrations.js";
import { up as upSharing } from "../../processors/sharing/migrations.js";

type Row = Record<string, unknown>;
const loose = (handle: unknown) => handle as Kysely<Record<string, Row>>;

const state = vi.hoisted(() => ({
  gateway: undefined as unknown,
  notifier: undefined as unknown,
  sharing: undefined as unknown,
  allocations: vi.fn(),
  unbound: [] as string[],
}));

vi.mock("../../processors/allocator/index.js", () => ({
  forgetAllocations: state.allocations,
}));
vi.mock("../../processors/agent-gateway/index.js", () => ({
  gatewayStarted: () => true,
  gateway: async () => ({ db: state.gateway }),
}));
vi.mock("../../processors/notifier/index.js", () => ({
  notifierDb: () => state.notifier,
}));
vi.mock("../../processors/sharing/index.js", () => ({
  sharingStarted: () => true,
  sharing: async () => state.sharing,
}));
vi.mock("../../processors/github-sync/index.js", () => ({
  githubSync: async () => ({
    tables: {
      bindings: async () => [
        { workspaceId: "w1", repositoryId: "r1" },
        { workspaceId: "w2", repositoryId: "r2" },
      ],
      unbind: async (id: string) => void state.unbound.push(id),
    },
  }),
}));

const { forgetWorkspace } =
  await import("../../subgraphs/ticket-landia/move-forget.js");

const AT = new Date("2026-12-01T10:00:00.000Z");
let db: ReturnType<typeof createTestRelationalDb>;

beforeAll(async () => {
  db = createTestRelationalDb();
  const gateway = await db.createNamespace("gateway");
  const notifier = await db.createNamespace("notifier");
  const sharing = await db.createNamespace("sharing");
  await upGateway(gateway as never);
  await upNotifier(notifier as never);
  await upSharing(sharing as never);
  Object.assign(state, { gateway, notifier, sharing });
  for (const workspace_id of ["w1", "w2"]) {
    await loose(gateway)
      .insertInto("agent_calls")
      .values({
        id: `c-${workspace_id}`,
        workspace_id,
        agent_id: "a",
        tool: "t",
        operation_ids: "[]",
        at: AT,
      })
      .execute();
    await loose(notifier)
      .insertInto("notifications")
      .values({
        id: `n-${workspace_id}`,
        workspace_id,
        drive_id: "d",
        address: "0xa",
        type: "MENTION",
        actor_kind: "HUMAN",
        source_operation_id: `s-${workspace_id}`,
        payload: "{}",
        created_at: AT,
      })
      .execute();
    await loose(sharing)
      .insertInto("invites")
      .values({
        id: `i-${workspace_id}`,
        workspace_id,
        token_hash: `h-${workspace_id}`,
        role: "MEMBER",
        project_ids: "[]",
        expires_at: AT,
        max_uses: 1,
        uses: 0,
        created_by: "0xa",
        created_at: AT,
      })
      .execute();
  }
});

afterAll(() => db.destroy());

describe("what the desktop forgets after a move", () => {
  // AC 02-11
  it("deletes the moved workspace's allocations and bindings, and keeps the rows step 5 has yet to copy", async () => {
    await forgetWorkspace({
      workspaceId: "w1",
      slug: "one",
      projectIds: ["p1"],
    });
    expect(state.allocations).toHaveBeenCalledWith("w1", ["p1"], "one");
    expect(state.unbound).toEqual(["r1"]);
    for (const [handle, table, kept] of [
      [state.gateway, "agent_calls", ["c-w1", "c-w2"]],
      [state.notifier, "notifications", ["n-w1", "n-w2"]],
      [state.sharing, "invites", ["i-w1", "i-w2"]],
    ] as const) {
      const rows = await loose(handle).selectFrom(table).select("id").execute();
      expect(rows.map((row) => row.id)).toEqual(
        expect.arrayContaining([...kept]),
      );
      expect(rows).toHaveLength(kept.length);
    }
  });
});
