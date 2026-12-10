/**
 * External refs (10 "External refs"): the id an importer gives each issue
 * it creates, unique in the workspace. The issue model is frozen, so the
 * ref lives in `agent_external_refs`. The batch lifecycle claims, settles
 * and releases rows ([writes](writes.ts)); this module reads them.
 */
import type { ExpressionBuilder, Kysely } from "kysely";
import { invalid, type ToolError } from "./errors.js";
import type { DB } from "./schema.js";
import { dropBatch, RESULT_TTL_MS } from "./writes.js";

/** The `issue` reference form that names an issue by its ref. */
export const EXT_PREFIX = "ext:";

export type RefHolder =
  | { kind: "free" }
  | { kind: "pending" }
  | { kind: "issue"; issueId: string };

/** Another create with the ref is prepared or committing. */
export const refPending = (): ToolError => ({
  code: "unavailable",
  message:
    "Another iy_issue_create with this externalRef is still running. Call again in a second: once it has created the issue, you get that issue with existing: true.",
  details: { retryAfter: 1, reason: "external_ref_pending" },
});

/** The issue that holds the ref couldn't be read, though the caller may see it. */
export const refUnreadable = (): ToolError => ({
  code: "unavailable",
  message:
    "The issue that holds this externalRef couldn't be read just now. Call again in a few seconds.",
  details: { retryAfter: 2 },
});

/** The ref is held in a project the caller can't see: nothing more is said. */
export const refInUse = (): ToolError =>
  invalid("externalRef", "externalRef is in use.");

/**
 * Whether an issue holds its ref: `live` while its document exists or the
 * index lists it, `gone` when neither does, `unknown` when a read failed.
 */
export type Liveness = "live" | "gone" | "unknown";

/**
 * The issue's {@link Liveness}. `issue` reads the issue's document and
 * throws when the read fails, rather than reading it as missing.
 */
export async function liveness(
  issueId: string,
  read: {
    issue: (id: string) => Promise<unknown>;
    indexed: (id: string) => Promise<boolean>;
  },
): Promise<Liveness> {
  try {
    if (await read.indexed(issueId)) return "live";
    return (await read.issue(issueId)) ? "live" : "gone";
  } catch {
    return "unknown";
  }
}

/** How many times a lookup releases a row a batch's end left behind before it gives up. */
const RELEASES = 3;

/**
 * Who holds `ref` in the workspace: nobody, a create on its way, or an
 * issue. A row left behind is released first: one whose batch expired
 * unclaimed, is gone, or was claimed by a commit that ran out its 10
 * minutes without creating the issue, and a `final` row whose issue was
 * deleted. A row the lookup can't settle because a read failed stays.
 */
export async function refHolder(
  db: Kysely<DB>,
  input: {
    workspaceId: string;
    ref: string;
    live: (issueId: string) => Promise<Liveness>;
    now: Date;
  },
): Promise<RefHolder> {
  const byKey = () =>
    db
      .deleteFrom("agent_external_refs")
      .where("workspace_id", "=", input.workspaceId)
      .where("external_ref", "=", input.ref);
  for (let attempt = 0; attempt < RELEASES; attempt++) {
    const row = await db
      .selectFrom("agent_external_refs")
      .select(["issue_id", "state", "prepare_id"])
      .where("workspace_id", "=", input.workspaceId)
      .where("external_ref", "=", input.ref)
      .executeTakeFirst();
    if (!row) return { kind: "free" };
    if (row.state === "final") {
      if ((await input.live(row.issue_id)) !== "gone")
        return { kind: "issue", issueId: row.issue_id };
      await byKey()
        .where("state", "=", "final")
        .where("issue_id", "=", row.issue_id)
        .execute();
      continue;
    }
    const prepareId = row.prepare_id ?? "";
    // This row, not one a later create claimed after it was released.
    const thisRow = (eb: ExpressionBuilder<DB, "agent_external_refs">) =>
      eb.and([
        eb("state", "=", "pending"),
        eb("issue_id", "=", row.issue_id),
        row.prepare_id === null
          ? eb("prepare_id", "is", null)
          : eb("prepare_id", "=", row.prepare_id),
      ]);
    const pending = () => byKey().where(thisRow);
    const batch = await db
      .selectFrom("prepared_writes")
      .select(["expires_at", "committed_at"])
      .where("prepare_id", "=", prepareId)
      .executeTakeFirst();
    if (!batch) {
      await pending().execute();
      continue;
    }
    if (!batch.committed_at) {
      if (new Date(batch.expires_at).getTime() > input.now.getTime())
        return { kind: "pending" };
      // A commit that claims the batch first keeps the ref.
      await dropBatch(db, prepareId, input.now);
      continue;
    }
    const live = await input.live(row.issue_id);
    if (live === "live") {
      // The commit created the issue; it may still be finishing, or it
      // stored a result that didn't know whether INIT_ISSUE applied.
      await db
        .updateTable("agent_external_refs")
        .set({ state: "final" })
        .where("workspace_id", "=", input.workspaceId)
        .where("external_ref", "=", input.ref)
        .where(thisRow)
        .execute();
      return { kind: "issue", issueId: row.issue_id };
    }
    // A row the commit's result settled is gone, so this commit is still
    // running or didn't learn whether INIT_ISSUE applied.
    const claimedFor =
      input.now.getTime() - new Date(batch.committed_at).getTime();
    if (live === "unknown" || claimedFor <= RESULT_TTL_MS)
      return { kind: "pending" };
    await pending().execute();
  }
  return { kind: "pending" };
}

/** The issue a `final` ref names in the workspace. */
export async function issueOfRef(
  db: Pick<Kysely<DB>, "selectFrom">,
  workspaceId: string,
  ref: string,
): Promise<string | undefined> {
  const row = await db
    .selectFrom("agent_external_refs")
    .select("issue_id")
    .where("workspace_id", "=", workspaceId)
    .where("external_ref", "=", ref)
    .where("state", "=", "final")
    .executeTakeFirst();
  return row?.issue_id;
}

/** The ref an issue holds, for its summary. */
export async function refOfIssue(
  db: Pick<Kysely<DB>, "selectFrom">,
  issueId: string,
): Promise<string | undefined> {
  const row = await db
    .selectFrom("agent_external_refs")
    .select("external_ref")
    .where("issue_id", "=", issueId)
    .where("state", "=", "final")
    .executeTakeFirst();
  return row?.external_ref;
}
