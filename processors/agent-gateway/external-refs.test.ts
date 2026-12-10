import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import type { Kysely } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import {
  liveness,
  originOfIssue,
  parseOrigin,
  refHolder,
  type Liveness,
  type Origin,
} from "./external-refs.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";
import type { ReadApi } from "./world.js";
import {
  commitBatch,
  dropBatches,
  prepareClaimed,
  PREPARE_TTL_MS,
  RESULT_TTL_MS,
  type SignItem,
} from "./writes.js";

let relational: IRelationalDb | undefined;

afterEach(async () => {
  await relational?.destroy();
  relational = undefined;
});

const signer = { address: "0xa1", appKey: "did:key:agent" };
const t0 = new Date("2026-12-10T00:00:00.000Z");
const expired = new Date(t0.getTime() + PREPARE_TTL_MS + 1);

const action = (id: string, type: string) =>
  ({
    id,
    type,
    scope: "global",
    input: {},
    timestampUtcMs: t0.toISOString(),
  }) as unknown as Action;

/** An operation on a document that already exists, so the batch records its head. */
const onOther: SignItem = {
  documentId: "issue-other",
  action: action("touch", "SET_PRIORITY"),
};

type Options = {
  /** How the reducer answers `INIT_ISSUE`. */
  init?: "applied" | "reducer-error";
  /** How the reducer answers the operation on the other document. */
  other?: "applied" | "reducer-error";
  createFails?: boolean;
  /** Holds every job until `finishJob`. */
  holdJobs?: boolean;
  /** How submitting the issue's operations fails, leaving their outcome unknown. */
  execute?: "throws" | "wait-rejects";
  get?: () => Promise<unknown>;
};

/** A gateway database with a reactor double the batches commit to. */
async function gateway(options: Options = {}) {
  relational = createTestRelationalDb();
  const db = (await relational.createNamespace(
    "AgentGateway",
  )) as unknown as Kysely<DB>;
  await up(db as never);
  let finishJob = () => {};
  const jobDone = new Promise<void>((resolve) => (finishJob = resolve));
  let created = 0;
  const executed: string[] = [];
  const read = {
    get: options.get ?? (() => Promise.resolve(revision(3))),
    waitForJob: async (jobId: string) => {
      if (options.holdJobs) await jobDone;
      if (jobId === "job-execute" && options.execute === "wait-rejects")
        throw new Error("Timed out waiting for the job.");
      return {
        status: "COMPLETED",
        result: {
          actions: [
            { actionId: "init-issue-new", kind: options.init ?? "applied" },
            { actionId: "init-issue-two", kind: "applied" },
            { actionId: onOther.action.id, kind: options.other ?? "applied" },
          ].map((entry) =>
            entry.kind === "reducer-error"
              ? { ...entry, code: "INVALID_INPUT", message: "Refused." }
              : entry,
          ),
        },
      };
    },
  } as unknown as ReadApi;
  const dispatch = {
    createInDrive: (_driveId: string, document: { header: { id: string } }) => {
      created += 1;
      if (options.createFails) return Promise.reject(new Error("No drive."));
      return Promise.resolve({
        id: "job-create",
        documentId: document.header.id,
      });
    },
    execute: (documentId: string) => {
      executed.push(documentId);
      return options.execute === "throws"
        ? Promise.reject(new Error("The queue didn't answer."))
        : Promise.resolve({ id: "job-execute" });
    },
  } as never;

  const prepare = (
    input: {
      ref?: string;
      issueId?: string;
      extra?: SignItem[];
      now?: Date;
      origin?: Origin;
    } = {},
  ) => {
    const issueId = input.issueId ?? "issue-new";
    return prepareClaimed(db, read, {
      workspaceId: "acme",
      appKey: signer.appKey,
      now: input.now ?? t0,
      body: {
        tool: "iy_issue_create",
        args: {},
        created: [{ driveId: "drive", document: { header: { id: issueId } } }],
        sign: [
          {
            documentId: issueId,
            action: action(`init-${issueId}`, "INIT_ISSUE"),
          },
          ...(input.extra ?? []),
        ],
      },
      claim: {
        ref: input.ref ?? "vetra-code:T-1",
        issueId,
        projectId: "project-1",
        agentId: "agent-1",
        ...(input.origin ? { origin: input.origin } : {}),
      },
    });
  };
  const commit = (prepareId: string, items: number, at = t0) =>
    commitBatch(
      db,
      { read, dispatch },
      {
        prepareId,
        workspaceId: "acme",
        signer,
        items: Array.from({ length: items }, () => ({
          signature: JSON.stringify(["sig"]),
        })),
        now: at,
      },
    );
  const refs = () =>
    db
      .selectFrom("agent_external_refs")
      .select(["external_ref", "issue_id", "state", "prepare_id"])
      .orderBy("external_ref")
      .execute();
  const batches = async () =>
    (await db.selectFrom("prepared_writes").select("prepare_id").execute())
      .length;
  const holder = (
    at: Date,
    live: (issueId: string) => Liveness = () => "gone",
    ref = "vetra-code:T-1",
  ) =>
    refHolder(db, {
      workspaceId: "acme",
      ref,
      live: (issueId) => Promise.resolve(live(issueId)),
      now: at,
    });
  return {
    db,
    prepare,
    commit,
    refs,
    batches,
    holder,
    finishJob,
    created: () => created,
    executed: () => executed,
  };
}

function revision(global: number) {
  return { header: { revision: { global } } };
}

async function prepared(
  batch: Awaited<ReturnType<typeof gateway>>,
  input: Parameters<Awaited<ReturnType<typeof gateway>>["prepare"]>[0] = {},
) {
  const result = await batch.prepare(input);
  if ("refTaken" in result) throw new Error("The ref was taken.");
  return result.prepareId;
}

describe("an external ref through its batch", () => {
  // AC 10-46
  it("turns final when the commit applies INIT_ISSUE, and a repeat sees it final", async () => {
    const batch = await gateway();
    const prepareId = await prepared(batch);
    expect(await batch.refs()).toEqual([
      {
        external_ref: "vetra-code:T-1",
        issue_id: "issue-new",
        state: "pending",
        prepare_id: prepareId,
      },
    ]);

    expect(await batch.commit(prepareId, 1)).toMatchObject({ ok: true });
    expect(await batch.commit(prepareId, 1)).toMatchObject({
      ok: true,
      repeated: true,
    });
    expect((await batch.refs()).map((row) => row.state)).toEqual(["final"]);
    expect(await batch.holder(t0, () => "live")).toEqual({
      kind: "issue",
      issueId: "issue-new",
    });
  });

  // AC 10-46
  it("is released when INIT_ISSUE fails", async () => {
    const batch = await gateway({ init: "reducer-error" });
    const prepareId = await prepared(batch);

    expect(await batch.commit(prepareId, 1)).toMatchObject({ ok: true });
    expect(await batch.refs()).toEqual([]);
    expect(await batch.holder(t0)).toEqual({ kind: "free" });
  });

  // AC 10-46
  it("is released when the issue's document isn't created", async () => {
    const batch = await gateway({ createFails: true });
    const prepareId = await prepared(batch);

    expect(await batch.commit(prepareId, 1)).toMatchObject({ ok: true });
    expect(await batch.refs()).toEqual([]);
  });

  // AC 10-46
  it("is released with a batch a late commit finds expired", async () => {
    const batch = await gateway();
    const prepareId = await prepared(batch);

    expect(await batch.commit(prepareId, 1, expired)).toMatchObject({
      ok: false,
      code: "prepare_expired",
    });
    expect(await batch.refs()).toEqual([]);
    expect(await batch.batches()).toBe(0);
  });

  // AC 10-46
  it("is released with an expired batch nobody commits, by the next create's lookup", async () => {
    const batch = await gateway();
    await prepared(batch);

    expect(await batch.holder(t0)).toEqual({ kind: "pending" });
    expect(await batch.holder(expired)).toEqual({ kind: "free" });
    expect(await batch.refs()).toEqual([]);
    expect(await batch.batches()).toBe(0);
    await prepared(batch, { issueId: "issue-two", now: expired });
    expect((await batch.refs()).map((row) => row.issue_id)).toEqual([
      "issue-two",
    ]);
  });

  // AC 10-46
  it("is released with a stale batch", async () => {
    let reads = 0;
    const batch = await gateway({
      get: () => Promise.resolve(revision(++reads)),
    });
    const prepareId = await prepared(batch, { extra: [onOther] });

    expect(await batch.commit(prepareId, 2)).toMatchObject({
      ok: false,
      code: "prepare_expired",
    });
    expect(await batch.refs()).toEqual([]);
    expect(batch.created()).toBe(0);
  });

  // AC 10-46
  it("is released with a revoked agent's batches, and a final ref stays", async () => {
    const batch = await gateway();
    const done = await prepared(batch, { ref: "vetra-code:T-1" });
    await batch.commit(done, 1);
    await prepared(batch, { ref: "vetra-code:T-2", issueId: "issue-two" });

    await dropBatches(batch.db, signer.appKey, "acme");

    expect(await batch.refs()).toEqual([
      expect.objectContaining({
        external_ref: "vetra-code:T-1",
        state: "final",
      }),
    ]);
  });
});

describe("two holders of one ref", () => {
  // AC 10-45
  it("give one claim to two creates at once", async () => {
    const batch = await gateway();

    const answers = await Promise.all([
      batch.prepare({ issueId: "issue-new" }),
      batch.prepare({ issueId: "issue-two" }),
    ]);

    expect(answers.filter((answer) => "refTaken" in answer)).toHaveLength(1);
    expect(await batch.refs()).toHaveLength(1);
    expect(await batch.batches()).toBe(1);
  });

  // AC 10-46
  it("leave the ref to a commit that claimed the batch before it expired", async () => {
    const batch = await gateway({ holdJobs: true });
    const prepareId = await prepared(batch);

    const first = batch.commit(prepareId, 1);
    await expect.poll(batch.created).toBe(1);
    expect(await batch.holder(expired)).toEqual({ kind: "pending" });
    batch.finishJob();

    expect(await first).toMatchObject({ ok: true, repeated: false });
    expect((await batch.refs()).map((row) => row.state)).toEqual(["final"]);
  });

  // AC 10-46
  it("release the ref when the drop wins over a stalled commit, which then writes nothing", async () => {
    let heldHead: ((head: unknown) => void) | undefined;
    let reads = 0;
    const batch = await gateway({
      get: () => {
        reads += 1;
        if (reads === 1) return Promise.resolve(revision(3));
        return new Promise((resolve) => (heldHead = resolve));
      },
    });
    const prepareId = await prepared(batch, { extra: [onOther] });

    const first = batch.commit(prepareId, 2);
    await expect.poll(() => heldHead).toBeDefined();
    expect(await batch.holder(expired)).toEqual({ kind: "free" });
    heldHead?.(revision(3));

    expect(await first).toMatchObject({ ok: false, code: "prepare_expired" });
    expect(batch.created()).toBe(0);
    expect(await batch.refs()).toEqual([]);
  });
});

describe("a lookup of a ref", () => {
  // AC 10-44
  it("frees the ref of a deleted issue", async () => {
    const batch = await gateway();
    await batch.commit(await prepared(batch), 1);

    expect(await batch.holder(t0)).toEqual({ kind: "free" });
    expect(await batch.refs()).toEqual([]);
  });

  // AC 10-46
  it("waits for a commit that never stored a result, and frees the ref after the 10 minutes a result is kept", async () => {
    const batch = await gateway({ holdJobs: true });
    const prepareId = await prepared(batch);
    void batch.commit(prepareId, 1);
    await expect.poll(batch.created).toBe(1);

    const late = new Date(t0.getTime() + RESULT_TTL_MS + 1);
    expect(await batch.holder(expired)).toEqual({ kind: "pending" });
    expect(await batch.holder(late)).toEqual({ kind: "free" });
    expect(await batch.refs()).toEqual([]);
  });

  // AC 10-46
  it("makes the ref final once the claimed commit's issue exists", async () => {
    const batch = await gateway({ holdJobs: true });
    const prepareId = await prepared(batch);
    const first = batch.commit(prepareId, 1);
    await expect.poll(batch.created).toBe(1);

    expect(
      await batch.holder(t0, (id) => (id === "issue-new" ? "live" : "gone")),
    ).toEqual({
      kind: "issue",
      issueId: "issue-new",
    });
    batch.finishJob();
    await first;
    expect((await batch.refs()).map((row) => row.state)).toEqual(["final"]);
  });
});

describe("a commit that can't tell whether INIT_ISSUE applied", () => {
  const later = (ms: number) => new Date(t0.getTime() + ms);

  // AC 10-46
  it.each(["wait-rejects", "throws"] as const)(
    "keeps the ref pending when the job's wait %s, and a lookup makes it final once the issue exists",
    async (execute) => {
      const batch = await gateway({ execute });
      const prepareId = await prepared(batch);

      expect(await batch.commit(prepareId, 1)).toMatchObject({
        ok: true,
        outcomes: [{ operation: "INIT_ISSUE", code: "unavailable" }],
      });
      expect(await batch.commit(prepareId, 1)).toMatchObject({
        ok: true,
        repeated: true,
        outcomes: [{ operation: "INIT_ISSUE", code: "unavailable" }],
      });
      expect((await batch.refs()).map((row) => row.state)).toEqual(["pending"]);
      expect(await batch.holder(later(60_000))).toEqual({ kind: "pending" });

      expect(await batch.holder(later(120_000), () => "live")).toEqual({
        kind: "issue",
        issueId: "issue-new",
      });
      expect((await batch.refs()).map((row) => row.state)).toEqual(["final"]);
    },
  );

  // AC 10-46
  it("frees the ref once the 10 minutes pass with no issue", async () => {
    const batch = await gateway({ execute: "wait-rejects" });
    await batch.commit(await prepared(batch), 1);

    expect(await batch.holder(later(RESULT_TTL_MS))).toEqual({
      kind: "pending",
    });
    const late = later(RESULT_TTL_MS + 1);
    expect(await batch.holder(late)).toEqual({ kind: "free" });
    expect(await batch.refs()).toEqual([]);
    await prepared(batch, { issueId: "issue-two", now: late });
    expect((await batch.refs()).map((row) => row.issue_id)).toEqual([
      "issue-two",
    ]);
  });

  // AC 10-44
  it("keeps the ref past the 10 minutes while the issue can't be read", async () => {
    const batch = await gateway({ execute: "wait-rejects" });
    await batch.commit(await prepared(batch), 1);

    expect(
      await batch.holder(later(RESULT_TTL_MS + 1), () => "unknown"),
    ).toEqual({ kind: "pending" });
    expect((await batch.refs()).map((row) => row.state)).toEqual(["pending"]);
  });
});

describe("whether an issue holds its ref", () => {
  const missing = () => Promise.resolve(undefined);
  const failed = () => Promise.reject(new Error("Read failed."));
  const notIndexed = () => Promise.resolve(false);

  // AC 10-44
  it("is live while the document exists or the index lists it", async () => {
    expect(
      await liveness("issue-1", {
        issue: () => Promise.resolve({ id: "issue-1" }),
        indexed: notIndexed,
      }),
    ).toBe("live");
    expect(
      await liveness("issue-1", {
        issue: failed,
        indexed: () => Promise.resolve(true),
      }),
    ).toBe("live");
    expect(
      await liveness("issue-1", { issue: missing, indexed: notIndexed }),
    ).toBe("gone");
  });

  // AC 10-44
  it("is unknown, not gone, when a read fails", async () => {
    expect(
      await liveness("issue-1", { issue: failed, indexed: notIndexed }),
    ).toBe("unknown");
    expect(await liveness("issue-1", { issue: missing, indexed: failed })).toBe(
      "unknown",
    );
  });

  // AC 10-44
  it("keeps a final ref when the read fails", async () => {
    const batch = await gateway();
    await batch.commit(await prepared(batch), 1);

    expect(await batch.holder(t0, () => "unknown")).toEqual({
      kind: "issue",
      issueId: "issue-new",
    });
    expect((await batch.refs()).map((row) => row.state)).toEqual(["final"]);
  });
});

describe("an origin", () => {
  const origin = {
    createdAt: "2024-03-01T09:30:00.000Z",
    author: "Dana",
    url: "https://tracker.example/T-1",
  };

  // AC 10-49
  it("is stored with the claim and returned once the ref is final", async () => {
    const batch = await gateway();
    const prepareId = await prepared(batch, { origin });
    expect(await originOfIssue(batch.db, "issue-new")).toBeUndefined();

    await batch.commit(prepareId, 1);
    expect(await originOfIssue(batch.db, "issue-new")).toEqual(origin);
  });

  // AC 10-49
  it("is released with its ref, and the next create's claim carries none", async () => {
    const batch = await gateway();
    await prepared(batch, { origin });
    expect(await batch.holder(expired)).toEqual({ kind: "free" });

    const again = await prepared(batch, { now: expired });
    await batch.commit(again, 1, expired);
    expect(await batch.refs()).toMatchObject([{ state: "final" }]);
    expect(await originOfIssue(batch.db, "issue-new")).toBeUndefined();
  });

  // AC 10-50
  it("takes a date or a date-time with an offset, and an http or https URL", () => {
    expect(
      parseOrigin({
        createdAt: "2024-03-01T10:30:00+01:00",
        author: "Dana",
        url: "http://tracker.example/T-1",
      }),
    ).toEqual({
      createdAt: "2024-03-01T09:30:00.000Z",
      author: "Dana",
      url: "http://tracker.example/T-1",
    });
    expect(parseOrigin({ createdAt: "2024-02-29" })).toEqual({
      createdAt: "2024-02-29",
    });
    for (const bad of [
      { createdAt: "2024-03-01T09:30:00" },
      { createdAt: "2023-02-29" },
      { createdAt: "March 1, 2024" },
      { createdAt: "2024-13-01T00:00:00Z" },
      { createdAt: "2024-02-30T00:00:00Z" },
      { createdAt: "2024-03-01T24:00:00Z" },
      { url: "javascript:alert(1)" },
      { url: "ftp://tracker.example/T-1" },
      { url: "tracker.example/T-1" },
    ])
      expect(parseOrigin(bad), JSON.stringify(bad)).toMatchObject({
        code: "invalid_input",
        details: { field: "origin" },
      });
  });
});

describe("a create batch with an operation on another issue", () => {
  /** A relation the create stores on its target, as `blocked_by` does. */
  const relation: SignItem = {
    documentId: onOther.documentId,
    action: action(onOther.action.id, "ADD_RELATION"),
  };

  // AC 10-53
  it("sends the other issue's operation after INIT_ISSUE applied, and the ref turns final when it fails", async () => {
    const batch = await gateway({ other: "reducer-error" });
    const prepareId = await prepared(batch, { extra: [relation] });
    const committed = await batch.commit(prepareId, 2);
    expect(committed).toMatchObject({
      ok: true,
      outcomes: [
        { operation: "INIT_ISSUE", documentId: "issue-new" },
        {
          operation: "ADD_RELATION",
          documentId: "issue-other",
          code: "invalid_input",
        },
      ],
    });
    expect(batch.executed()).toEqual(["issue-new", "issue-other"]);
    expect(await batch.refs()).toMatchObject([{ state: "final" }]);
  });

  // AC 10-53
  it("doesn't send it when INIT_ISSUE is refused, and frees the ref", async () => {
    const batch = await gateway({ init: "reducer-error" });
    const prepareId = await prepared(batch, { extra: [relation] });
    const committed = await batch.commit(prepareId, 2);
    expect(committed).toMatchObject({
      ok: true,
      outcomes: [
        { operation: "INIT_ISSUE", code: "invalid_input" },
        {
          operation: "ADD_RELATION",
          documentId: "issue-other",
          code: "unavailable",
          message: "Not sent, because the issue's creation wasn't confirmed.",
        },
      ],
    });
    expect(batch.executed()).toEqual(["issue-new"]);
    expect(await batch.refs()).toEqual([]);
  });

  // AC 10-53
  it("doesn't send it when INIT_ISSUE's outcome is unknown, and keeps the ref pending", async () => {
    const batch = await gateway({ execute: "throws" });
    const prepareId = await prepared(batch, { extra: [relation] });
    expect(await batch.commit(prepareId, 2)).toMatchObject({
      ok: true,
      outcomes: [
        { operation: "INIT_ISSUE", code: "unavailable" },
        { operation: "ADD_RELATION", code: "unavailable" },
      ],
    });
    expect(batch.executed()).toEqual(["issue-new"]);
    expect(await batch.refs()).toMatchObject([{ state: "pending" }]);
  });

  // AC 10-53
  it("doesn't send it when the issue's document isn't created", async () => {
    const batch = await gateway({ createFails: true });
    const prepareId = await prepared(batch, { extra: [relation] });
    await batch.commit(prepareId, 2);
    expect(batch.executed()).toEqual([]);
    expect(await batch.refs()).toEqual([]);
  });
});
