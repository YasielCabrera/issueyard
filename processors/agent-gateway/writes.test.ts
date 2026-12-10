import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import type { Kysely } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";
import type { ReadApi } from "./world.js";
import { commitBatch, prepareBatch, PREPARE_TTL_MS } from "./writes.js";

let relational: IRelationalDb | undefined;

afterEach(async () => {
  await relational?.destroy();
  relational = undefined;
});

const signer = { address: "0xa1", appKey: "did:key:agent" };
const action = {
  id: "action-1",
  type: "SET_PRIORITY",
  scope: "global",
  input: { priority: "HIGH" },
  timestampUtcMs: "2026-12-10T00:00:00.000Z",
} as unknown as Action;

const revision = (global: number) => ({ header: { revision: { global } } });

/**
 * A prepared one-operation batch on a fresh database. `get` answers the
 * document's head, and the job finishes when the test calls `finishJob`.
 */
async function prepared(get: () => Promise<unknown>) {
  relational = createTestRelationalDb();
  const db = (await relational.createNamespace(
    "AgentGateway",
  )) as unknown as Kysely<DB>;
  await up(db as never);
  let finishJob = () => {};
  const jobDone = new Promise<void>((resolve) => (finishJob = resolve));
  let executed = 0;
  const read = {
    get,
    waitForJob: async () => {
      await jobDone;
      return {
        status: "COMPLETED",
        result: { actions: [{ actionId: action.id, kind: "applied" }] },
      };
    },
  } as unknown as ReadApi;
  const dispatch = {
    execute: () => {
      executed += 1;
      return Promise.resolve({ id: "job-1" });
    },
  } as never;
  const now = new Date();
  const { prepareId } = await prepareBatch(db, read, {
    workspaceId: "acme",
    appKey: signer.appKey,
    body: {
      tool: "iy_issue_update",
      args: {},
      created: [],
      sign: [{ documentId: "issue-1", action }],
    },
    now,
  });
  const commit = (at = now) =>
    commitBatch(
      db,
      { read, dispatch },
      {
        prepareId,
        workspaceId: "acme",
        signer,
        items: [{ id: action.id, signature: JSON.stringify(["sig"]) }],
        now: at,
      },
    );
  const stored = async () =>
    (
      await db
        .selectFrom("prepared_writes")
        .select("prepare_id")
        .where("prepare_id", "=", prepareId)
        .execute()
    ).length;
  const expired = new Date(now.getTime() + PREPARE_TTL_MS + 1);
  return {
    commit,
    finishJob,
    executed: () => executed,
    stored,
    expired,
  };
}

const outcomes = [{ operation: "SET_PRIORITY", documentId: "issue-1" }];

describe("commitBatch order", () => {
  it("sends the documents in sign order, so a plan's attachments land on the issue before INIT_PLAN", async () => {
    relational = createTestRelationalDb();
    const db = (await relational.createNamespace(
      "AgentGateway",
    )) as unknown as Kysely<DB>;
    await up(db as never);
    const sent: string[] = [];
    const attach = { ...action, id: "attach-1", type: "ADD_ATTACHMENT" };
    const init = { ...action, id: "init-plan", type: "INIT_PLAN" };
    const read = {
      get: () => Promise.resolve(revision(3)),
      waitForJob: () =>
        Promise.resolve({
          status: "COMPLETED",
          result: {
            actions: [attach.id, init.id].map((actionId) => ({
              actionId,
              kind: "applied",
            })),
          },
        }),
    } as unknown as ReadApi;
    const dispatch = {
      createInDrive: (_drive: string, document: { header: { id: string } }) =>
        Promise.resolve({ id: "job-create", documentId: document.header.id }),
      execute: (documentId: string) => {
        sent.push(documentId);
        return Promise.resolve({ id: `job-${documentId}` });
      },
    } as never;
    const now = new Date();
    const { prepareId } = await prepareBatch(db, read, {
      workspaceId: "acme",
      appKey: signer.appKey,
      body: {
        tool: "iy_plan_create",
        args: {},
        created: [
          { driveId: "drive", document: { header: { id: "plan-new" } } },
        ],
        sign: [
          { documentId: "issue-1", action: attach },
          { documentId: "plan-new", action: init },
        ],
      },
      now,
    });
    const result = await commitBatch(
      db,
      { read, dispatch },
      {
        prepareId,
        workspaceId: "acme",
        signer,
        items: [attach, init].map((item) => ({
          id: item.id,
          signature: JSON.stringify(["sig"]),
        })),
        now,
      },
    );
    expect(result).toMatchObject({ ok: true });
    expect(sent).toEqual(["issue-1", "plan-new"]);
  });
});

describe("commitBatch", () => {
  // AC 10-34
  it("answers a repeat unavailable while the first commit runs, and the first result after", async () => {
    const batch = await prepared(() => Promise.resolve(revision(3)));

    const first = batch.commit();
    await expect.poll(batch.executed).toBe(1);
    expect(await batch.commit()).toMatchObject({
      ok: false,
      code: "unavailable",
    });
    batch.finishJob();
    expect(await first).toMatchObject({ ok: true, outcomes, repeated: false });
    expect(await batch.commit()).toMatchObject({
      ok: true,
      outcomes,
      repeated: true,
    });
    expect(batch.executed()).toBe(1);
  });

  // AC 10-34
  it("answers a repeat that sees the first commit's write unavailable, not prepare_expired", async () => {
    // The repeat reads the batch before the first commit claims it, and the
    // document's head after the first commit wrote it.
    let heldHead: ((head: unknown) => void) | undefined;
    let reads = 0;
    const batch = await prepared(() => {
      reads += 1;
      if (reads !== 2) return Promise.resolve(revision(3));
      return new Promise((resolve) => (heldHead = resolve));
    });

    const repeat = batch.commit();
    await expect.poll(() => heldHead).toBeDefined();
    const first = batch.commit();
    await expect.poll(batch.executed).toBe(1);
    heldHead?.(revision(4));
    expect(await repeat).toMatchObject({ ok: false, code: "unavailable" });
    batch.finishJob();
    expect(await first).toMatchObject({ ok: true, outcomes });
    expect(batch.executed()).toBe(1);
  });

  // AC 10-34
  it("refuses a stale batch nobody committed with prepare_expired, and drops it", async () => {
    // Someone else's operation lands between prepare and commit.
    let reads = 0;
    const batch = await prepared(() => Promise.resolve(revision(++reads)));

    expect(await batch.commit()).toMatchObject({
      ok: false,
      code: "prepare_expired",
    });
    expect(batch.executed()).toBe(0);
    expect(await batch.stored()).toBe(0);
  });

  // AC 10-34
  it("answers a repeat after expiry unavailable while a commit sent before expiry runs", async () => {
    const batch = await prepared(() => Promise.resolve(revision(3)));

    const first = batch.commit();
    await expect.poll(batch.executed).toBe(1);
    expect(await batch.commit(batch.expired)).toMatchObject({
      ok: false,
      code: "unavailable",
    });
    expect(await batch.stored()).toBe(1);
    batch.finishJob();
    expect(await first).toMatchObject({ ok: true, outcomes });
    expect(batch.executed()).toBe(1);
  });

  // AC 10-34
  it("drops an expired batch a stalled commit hasn't claimed, which then writes nothing", async () => {
    // The first commit, sent before expiry, stalls reading the head.
    let heldHead: ((head: unknown) => void) | undefined;
    let reads = 0;
    const batch = await prepared(() => {
      reads += 1;
      if (reads === 1) return Promise.resolve(revision(3));
      return new Promise((resolve) => (heldHead = resolve));
    });

    const first = batch.commit();
    await expect.poll(() => heldHead).toBeDefined();
    expect(await batch.commit(batch.expired)).toMatchObject({
      ok: false,
      code: "prepare_expired",
    });
    expect(await batch.stored()).toBe(0);
    heldHead?.(revision(3));
    expect(await first).toMatchObject({ ok: false, code: "prepare_expired" });
    expect(batch.executed()).toBe(0);
  });
});
