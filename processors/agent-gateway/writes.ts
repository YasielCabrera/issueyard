/**
 * Signing writes (10 "Signing writes"): the route prepares a batch, the
 * bridge signs each item with the agent key, and `iy_commit` submits the
 * signed items through `module.dispatch`, which keeps their signatures
 * (Q7). The Switchboard never signs for an agent.
 */
import type { IProcessorDispatch } from "@powerhousedao/shared/processors";
import type { Action } from "document-model";
import type { Kysely, Transaction } from "kysely";
import { mcpCode, sentence } from "./errors.js";
import type { Origin } from "./external-refs.js";
import { randomHex } from "./random.js";
import type { DB } from "./schema.js";
import type { ReadApi } from "./world.js";

export const PREPARE_TTL_MS = 60_000;
export const RESULT_TTL_MS = 10 * 60_000;
/** The app name the route writes into `context.signer`; the signature doesn't cover it. */
export const AGENT_APP_NAME = "issueyard-mcp";

export type SignItem = { documentId: string; action: Action };

export type PreparedDocument = {
  driveId: string;
  document: { header: { id: string } } & Record<string, unknown>;
};

/** What a prepared batch holds until `iy_commit`. */
export type BatchBody = {
  tool: string;
  args: Record<string, unknown>;
  label?: string;
  created: PreparedDocument[];
  sign: SignItem[];
  /** What the tool's result adds, such as `publishReason`. */
  extra?: Record<string, unknown>;
  /** An item of `iy_issue_create_many`: its result doesn't wait for the number. */
  many?: true;
};

export type Outcome = {
  operation: string;
  documentId: string;
  code?: string;
  message?: string;
};

export type Signer = { address: string; appKey: string };

export type CommitResult =
  | { ok: true; body: BatchBody; outcomes: Outcome[]; repeated: boolean }
  | {
      ok: false;
      code: "prepare_expired" | "invalid_input" | "unavailable";
      message: string;
    };

const expiredBatch = (): CommitResult => ({
  ok: false,
  code: "prepare_expired",
  message: sentence("prepare_expired"),
});

/** Another commit of the batch claimed it and hasn't stored its result yet. */
const runningBatch = (): CommitResult => ({
  ok: false,
  code: "unavailable",
  message:
    "An earlier commit of this batch is still running. Call iy_commit again with the same prepareId shortly.",
});

/** A document's place in its global log, compared at commit. */
async function headOf(read: ReadApi, documentId: string): Promise<number> {
  const document = await read.get(documentId);
  return document?.header.revision?.global ?? -1;
}

/** The `externalRef` a create batch claims (10 "External refs"). */
export type RefClaim = {
  ref: string;
  issueId: string;
  projectId: string;
  agentId: string;
  origin?: Origin;
};

export type Prepared = {
  prepareId: string;
  expiresAt: string;
  items: SignItem[];
};

type PrepareInput = {
  workspaceId: string;
  appKey: string;
  body: BatchBody;
  now: Date;
};

/** Stores a batch for the bridge to sign. */
export async function prepareBatch(
  db: Kysely<DB>,
  read: ReadApi,
  input: PrepareInput,
): Promise<Prepared> {
  return (await storeBatch(db, read, input)) as Prepared;
}

/**
 * Stores a create batch and, in the same transaction, the `pending` row
 * that claims its ref; `refTaken` when another row holds the ref.
 */
export async function prepareClaimed(
  db: Kysely<DB>,
  read: ReadApi,
  input: PrepareInput & { claim: RefClaim },
): Promise<Prepared | { refTaken: true }> {
  return storeBatch(db, read, input, input.claim);
}

async function storeBatch(
  db: Kysely<DB>,
  read: ReadApi,
  input: PrepareInput,
  claim?: RefClaim,
): Promise<Prepared | { refTaken: true }> {
  const created = new Set(
    input.body.created.map((entry) => entry.document.header.id),
  );
  const heads: Record<string, number> = {};
  for (const { documentId } of input.body.sign) {
    if (created.has(documentId) || documentId in heads) continue;
    heads[documentId] = await headOf(read, documentId);
  }
  const prepareId = randomHex();
  const expiresAt = new Date(input.now.getTime() + PREPARE_TTL_MS);
  const stored = await db.transaction().execute(async (trx) => {
    if (claim) {
      const claimed = await trx
        .insertInto("agent_external_refs")
        .values({
          workspace_id: input.workspaceId,
          external_ref: claim.ref,
          issue_id: claim.issueId,
          project_id: claim.projectId,
          agent_id: claim.agentId,
          state: "pending",
          prepare_id: prepareId,
          origin_json: claim.origin ? JSON.stringify(claim.origin) : null,
          created_at: input.now,
        })
        .onConflict((oc) => oc.doNothing())
        .returning("external_ref")
        .executeTakeFirst();
      if (!claimed) return false;
    }
    await trx
      .insertInto("prepared_writes")
      .values({
        prepare_id: prepareId,
        workspace_id: input.workspaceId,
        agent_app_key: input.appKey,
        expires_at: expiresAt,
        items: JSON.stringify(input.body) as never,
        heads: JSON.stringify(heads) as never,
        result: null,
        committed_at: null,
      })
      .execute();
    return true;
  });
  if (!stored) return { refTaken: true };
  // The bridge signs what the batch stores: a JSON round trip drops the
  // `undefined` fields an action creator leaves.
  return {
    prepareId,
    expiresAt: expiresAt.toISOString(),
    items: (JSON.parse(JSON.stringify(input.body)) as BatchBody).sign,
  };
}

/**
 * Deletes the `pending` ref rows of these batches. Only a batch's end calls
 * it, so a `final` row is never released.
 */
async function releaseRefs(
  db: Kysely<DB> | Transaction<DB>,
  prepareIds: string[],
): Promise<void> {
  if (prepareIds.length === 0) return;
  await db
    .deleteFrom("agent_external_refs")
    .where("prepare_id", "in", prepareIds)
    .where("state", "=", "pending")
    .execute();
}

/**
 * Drops a batch no commit has claimed, with its ref, in one transaction;
 * with `expiredBy`, only a batch expired by then. False when a commit
 * claimed the batch first, or it's gone.
 */
export async function dropBatch(
  db: Kysely<DB>,
  prepareId: string,
  expiredBy?: Date,
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    let drop = trx
      .deleteFrom("prepared_writes")
      .where("prepare_id", "=", prepareId)
      .where("committed_at", "is", null);
    if (expiredBy) drop = drop.where("expires_at", "<=", expiredBy);
    const dropped = await drop.executeTakeFirst();
    if (dropped.numDeletedRows === 0n) return false;
    await releaseRefs(trx, [prepareId]);
    return true;
  });
}

/**
 * The ref rows a committed batch claimed: `final` once its issue's
 * `INIT_ISSUE` applied, kept `pending` while that outcome is unknown (the
 * action may still apply; the holder lookup settles the row), and deleted
 * when the document or `INIT_ISSUE` failed.
 */
async function settleRefs(
  trx: Transaction<DB>,
  prepareId: string,
  outcomes: Outcome[],
  failedCreate: Set<string>,
): Promise<void> {
  const inits = outcomes.filter(
    (outcome) => outcome.operation === "INIT_ISSUE",
  );
  const created = inits
    .filter((outcome) => !outcome.code)
    .map((outcome) => outcome.documentId);
  const unknown = inits
    .filter(
      (outcome) =>
        outcome.code === "unavailable" && !failedCreate.has(outcome.documentId),
    )
    .map((outcome) => outcome.documentId);
  if (created.length > 0)
    await trx
      .updateTable("agent_external_refs")
      .set({ state: "final" })
      .where("prepare_id", "=", prepareId)
      .where("state", "=", "pending")
      .where("issue_id", "in", created)
      .execute();
  let release = trx
    .deleteFrom("agent_external_refs")
    .where("prepare_id", "=", prepareId)
    .where("state", "=", "pending");
  if (unknown.length > 0)
    release = release.where("issue_id", "not in", unknown);
  await release.execute();
}

function parsed<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function signed(
  action: Action,
  signer: Signer,
  signature: string,
): Action | undefined {
  let tuple: unknown;
  try {
    tuple = JSON.parse(signature);
  } catch {
    return undefined;
  }
  if (!Array.isArray(tuple) || !tuple.every((part) => typeof part === "string"))
    return undefined;
  return {
    ...action,
    context: {
      ...action.context,
      signer: {
        user: { address: signer.address, networkId: "eip155", chainId: 1 },
        app: { name: AGENT_APP_NAME, key: signer.appKey },
        signatures: [tuple as never],
      },
    },
  };
}

function outcomesOfJob(
  items: SignItem[],
  job: Awaited<ReturnType<ReadApi["waitForJob"]>> | undefined,
  failure?: string,
): Outcome[] {
  return items.map(({ documentId, action }) => {
    const base = { operation: action.type, documentId };
    const result = job?.result?.actions.find(
      (entry) => entry.actionId === action.id,
    );
    if (result?.kind === "applied") return base;
    if (result?.kind === "reducer-error") {
      const code = result.code ?? "INVALID_INPUT";
      return {
        ...base,
        code: mcpCode(code),
        message: result.message || sentence(code),
      };
    }
    if (result)
      return {
        ...base,
        code: "denied",
        message: result.reason ?? sentence("FORBIDDEN"),
      };
    return {
      ...base,
      code: "unavailable",
      message: failure ?? job?.error?.message ?? sentence("QUERY_TIMEOUT"),
    };
  });
}

/**
 * Step 3 of signing writes. A repeated `prepareId` gets the first result
 * for 10 minutes, or `unavailable` while the first commit still runs. An
 * expired batch, or one whose documents changed since prepare (its
 * operations would sort before the changes, Q7), is refused unless a commit
 * has claimed it.
 */
export async function commitBatch(
  db: Kysely<DB>,
  deps: { read: ReadApi; dispatch: IProcessorDispatch },
  input: {
    prepareId: string;
    workspaceId: string;
    signer: Signer;
    items: { id?: string; signature: string }[];
    now: Date;
  },
): Promise<CommitResult> {
  const row = await db
    .selectFrom("prepared_writes")
    .selectAll()
    .where("prepare_id", "=", input.prepareId)
    .executeTakeFirst();
  if (
    !row ||
    row.agent_app_key !== input.signer.appKey ||
    row.workspace_id !== input.workspaceId
  )
    return expiredBatch();
  const body = parsed<BatchBody>(row.items);
  if (row.committed_at) {
    const age = input.now.getTime() - new Date(row.committed_at).getTime();
    const stored = row.result
      ? parsed<{ outcomes: Outcome[] }>(row.result)
      : undefined;
    if (age > RESULT_TTL_MS) return expiredBatch();
    if (!stored) return runningBatch();
    return { ok: true, body, outcomes: stored.outcomes, repeated: true };
  }
  // A commit that arrived before expiry may still claim the batch, so a late
  // one drops it only while it's unclaimed.
  const drop = async () =>
    (await dropBatch(db, input.prepareId)) ? expiredBatch() : runningBatch();
  if (new Date(row.expires_at).getTime() <= input.now.getTime()) return drop();
  if (input.items.length !== body.sign.length)
    return {
      ok: false,
      code: "invalid_input",
      message: "Send one signature for each prepared operation, in order.",
    };
  const actions: SignItem[] = [];
  for (const [index, prepared] of body.sign.entries()) {
    const item = input.items[index];
    const action =
      item.id === undefined || item.id === prepared.action.id
        ? signed(prepared.action, input.signer, item.signature)
        : undefined;
    if (!action)
      return {
        ok: false,
        code: "invalid_input",
        message: "The signed items don't match the prepared batch.",
      };
    actions.push({ documentId: prepared.documentId, action });
  }
  const heads = parsed<Record<string, number>>(row.heads);
  for (const [documentId, head] of Object.entries(heads)) {
    // A commit racing this one may have claimed the batch and written it.
    if ((await headOf(deps.read, documentId)) !== head) return drop();
  }
  // Claim the batch, so a second commit racing this one writes nothing.
  const claimed = await db
    .updateTable("prepared_writes")
    .set({ committed_at: input.now })
    .where("prepare_id", "=", input.prepareId)
    .where("committed_at", "is", null)
    .returning("prepare_id")
    .executeTakeFirst();
  if (!claimed) {
    // Another commit claimed it, or a late commit or a revocation dropped it.
    const still = await db
      .selectFrom("prepared_writes")
      .select("prepare_id")
      .where("prepare_id", "=", input.prepareId)
      .executeTakeFirst();
    return still ? runningBatch() : expiredBatch();
  }

  const byAction = new Map<string, Outcome>();
  const record = (items: SignItem[], results: Outcome[]) =>
    items.forEach((item, index) =>
      byAction.set(item.action.id, results[index]),
    );
  const failedCreate = new Set<string>();
  for (const { driveId, document } of body.created) {
    try {
      const created = await deps.dispatch.createInDrive(
        driveId,
        document as never,
      );
      const job = await deps.read.waitForJob(created.id);
      if (created.documentId !== document.header.id || job.status === "FAILED")
        failedCreate.add(document.header.id);
    } catch {
      failedCreate.add(document.header.id);
    }
  }
  const byDocument = new Map<string, SignItem[]>();
  for (const item of actions)
    byDocument.set(item.documentId, [
      ...(byDocument.get(item.documentId) ?? []),
      item,
    ]);
  // Documents go in sign order: a plan create sends its issue's attachments
  // before INIT_PLAN, and an issue create signs INIT_ISSUE before its
  // relations. When an INIT_ISSUE didn't apply, the operations on other
  // documents aren't sent (10 "Relations on create").
  const isNew = (documentId: string) =>
    body.created.some((entry) => entry.document.header.id === documentId);
  // An INIT_ISSUE whose outcome isn't recorded yet counts as failed, so the
  // guard holds whatever order a tool signs in.
  const init = actions.find((item) => item.action.type === "INIT_ISSUE");
  const initFailed = () =>
    init !== undefined &&
    (!byAction.has(init.action.id) || !!byAction.get(init.action.id)?.code);
  for (const [documentId, items] of byDocument) {
    if (failedCreate.has(documentId)) {
      record(
        items,
        outcomesOfJob(items, undefined, "The document couldn't be created."),
      );
      continue;
    }
    if (!isNew(documentId) && initFailed()) {
      record(
        items,
        outcomesOfJob(
          items,
          undefined,
          "Not sent, because the issue's creation wasn't confirmed.",
        ),
      );
      continue;
    }
    try {
      const submitted = await deps.dispatch.execute(
        documentId,
        "main",
        items.map((item) => item.action),
      );
      record(
        items,
        outcomesOfJob(items, await deps.read.waitForJob(submitted.id)),
      );
    } catch (error) {
      record(
        items,
        outcomesOfJob(
          items,
          undefined,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }
  const outcomes = body.sign.map(
    (prepared) => byAction.get(prepared.action.id) as Outcome,
  );
  // A repeat that sees the result sees the ref settled too.
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("prepared_writes")
      .set({ result: JSON.stringify({ outcomes }) as never })
      .where("prepare_id", "=", input.prepareId)
      .execute();
    await settleRefs(trx, input.prepareId, outcomes, failedCreate);
  });
  return { ok: true, body, outcomes, repeated: false };
}

/** The `applied` and `failed` lists of every write result (10 "Results"). */
export function appliedAndFailed(outcomes: Outcome[]) {
  return {
    applied: outcomes
      .filter((outcome) => !outcome.code)
      .map(({ operation, documentId }) => ({ operation, documentId })),
    failed: outcomes
      .filter((outcome) => outcome.code)
      .map((outcome) => ({
        operation: outcome.operation,
        documentId: outcome.documentId,
        code: outcome.code as string,
        message: outcome.message ?? sentence("INVALID_INPUT"),
      })),
  };
}

/**
 * Drops a revoked agent's unclaimed batches in one workspace, with their
 * refs (10 "Expiry and revocation").
 */
export async function dropBatches(
  db: Kysely<DB>,
  appKey: string,
  workspaceId: string,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const dropped = await trx
      .deleteFrom("prepared_writes")
      .where("agent_app_key", "=", appKey)
      .where("workspace_id", "=", workspaceId)
      .where("committed_at", "is", null)
      .returning("prepare_id")
      .execute();
    await releaseRefs(
      trx,
      dropped.map((row) => row.prepare_id),
    );
  });
}
