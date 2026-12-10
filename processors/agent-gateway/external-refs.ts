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

/**
 * The refs a workspace move carries (02 "Moving a workspace to a cloud home",
 * step 5), which arrive `final`: the `final` ones, and the `pending` ones of
 * a committed batch, whose INIT_ISSUE may have applied. A `pending` row of a
 * batch nobody committed, or of one that's gone, stays: batches don't move.
 */
export const movesWithWorkspace = (
  eb: ExpressionBuilder<DB, "agent_external_refs">,
) =>
  eb.or([
    eb("state", "=", "final"),
    eb(
      "prepare_id",
      "in",
      eb
        .selectFrom("prepared_writes")
        .select("prepare_id")
        .where("committed_at", "is not", null),
    ),
  ]);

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

/**
 * An importer's claim of where an issue came from (10 "External refs"). It
 * is data, never the issue's `createdAt` or `createdBy`.
 */
export type Origin = { createdAt?: string; author?: string; url?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME =
  /^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

const badOrigin = (message: string) => invalid("origin", message);

/** Control, zero-width and bidi characters, which a one-line name never needs. */
const HIDDEN = /[\p{Cc}\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;

/** A real calendar day: Date.parse rolls 2024-02-30 over to March. */
export function isDay(text: string): boolean {
  if (!DATE.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/**
 * `origin` as stored: a date as given, a date-time in UTC. The input schema
 * has already checked its shape and lengths.
 */
export function parseOrigin(
  value: Record<string, unknown>,
): Origin | ToolError {
  const origin: Origin = {};
  if (typeof value.createdAt === "string") {
    const text = value.createdAt;
    const day = text.slice(0, 10);
    const time = text.slice(10);
    if (!isDay(day) || (time !== "" && !TIME.test(time)))
      return badOrigin(
        "origin.createdAt: give a date as YYYY-MM-DD or a date-time with its offset, such as 2024-03-01T09:30:00Z.",
      );
    origin.createdAt = time ? new Date(Date.parse(text)).toISOString() : text;
    if (!/^\d{4}-/.test(origin.createdAt))
      return badOrigin("origin.createdAt: give a year from 0000 to 9999.");
  }
  if (typeof value.author === "string") {
    if (HIDDEN.test(value.author))
      return badOrigin(
        "origin.author: give a name on one line, without control or direction characters.",
      );
    origin.author = value.author.trim();
  }
  if (typeof value.url === "string") {
    let parsed: URL | undefined;
    try {
      parsed = new URL(value.url);
    } catch {
      parsed = undefined;
    }
    if (
      !parsed ||
      (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    )
      return badOrigin(
        "origin.url: give an http or https URL of at most 2,000 characters.",
      );
    origin.url = parsed.href;
  }
  return origin;
}

/** The origin stored with the ref an issue holds. */
export async function originOfIssue(
  db: Pick<Kysely<DB>, "selectFrom">,
  issueId: string,
): Promise<Origin | undefined> {
  const row = await db
    .selectFrom("agent_external_refs")
    .select("origin_json")
    .where("issue_id", "=", issueId)
    .where("state", "=", "final")
    .executeTakeFirst();
  const stored =
    typeof row?.origin_json === "string"
      ? (JSON.parse(row.origin_json) as unknown)
      : row?.origin_json;
  return stored && typeof stored === "object" && !Array.isArray(stored)
    ? stored
    : undefined;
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
