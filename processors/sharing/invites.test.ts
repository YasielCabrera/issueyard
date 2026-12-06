import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  insertInvite,
  inviteByHash,
  invitesOf,
  refundInviteUse,
  revokeInviteRow,
  spendInviteUse,
  type InviteRecord,
} from "./invites.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";

let relational: IRelationalDb | undefined;
let db: Kysely<DB>;

beforeEach(async () => {
  relational = createTestRelationalDb();
  const store = await relational.createNamespace("Sharing");
  await up(store);
  db = store as unknown as Kysely<DB>;
});

afterEach(async () => {
  await relational?.destroy();
});

const invite = (overrides: Partial<InviteRecord> = {}): InviteRecord => ({
  id: "i1",
  workspaceId: "w1",
  tokenHash: "hash-1",
  role: "MEMBER",
  projectIds: ["p1", "p2"],
  expiresAt: new Date("2026-12-12T00:00:00.000Z"),
  maxUses: 2,
  uses: 0,
  createdBy: "0xabc",
  createdAt: new Date("2026-12-05T00:00:00.000Z"),
  revokedAt: null,
  ...overrides,
});

describe("the invites table", () => {
  // AC 04-10
  it("finds an invite by the hash of its token and keeps nothing else of the token", async () => {
    await insertInvite(db, invite());
    expect(await inviteByHash(db, "hash-1")).toEqual(invite());
    expect(await inviteByHash(db, "the-token-itself")).toBeUndefined();
    const columns = Object.keys(
      await db.selectFrom("invites").selectAll().executeTakeFirstOrThrow(),
    );
    expect(columns).not.toContain("token");
  });

  // AC 04-10
  it("lists a workspace's invites newest first", async () => {
    await insertInvite(db, invite());
    await insertInvite(
      db,
      invite({
        id: "i2",
        tokenHash: "hash-2",
        createdAt: new Date("2026-12-06T00:00:00.000Z"),
      }),
    );
    await insertInvite(
      db,
      invite({ id: "i3", tokenHash: "hash-3", workspaceId: "w2" }),
    );
    expect((await invitesOf(db, "w1")).map((row) => row.id)).toEqual([
      "i2",
      "i1",
    ]);
  });

  // AC 04-10
  it("counts uses up to the maximum, and gives one back", async () => {
    await insertInvite(db, invite());
    expect(await spendInviteUse(db, "i1")).toBe(true);
    expect(await spendInviteUse(db, "i1")).toBe(true);
    expect(await spendInviteUse(db, "i1")).toBe(false);
    expect((await inviteByHash(db, "hash-1"))?.uses).toBe(2);
    await refundInviteUse(db, "i1");
    expect((await inviteByHash(db, "hash-1"))?.uses).toBe(1);
    expect(await spendInviteUse(db, "i1")).toBe(true);
  });

  // AC 04-10
  it("revokes by workspace, keeps the first revocation time, and spends no use afterwards", async () => {
    await insertInvite(db, invite());
    const first = new Date("2026-12-06T10:00:00.000Z");
    expect(await revokeInviteRow(db, "w2", "i1", first)).toBe(false);
    expect(await revokeInviteRow(db, "w1", "i1", first)).toBe(true);
    expect(
      await revokeInviteRow(db, "w1", "i1", new Date("2026-12-07T00:00:00Z")),
    ).toBe(true);
    expect((await inviteByHash(db, "hash-1"))?.revokedAt).toEqual(first);
    expect(await spendInviteUse(db, "i1")).toBe(false);
  });
});
