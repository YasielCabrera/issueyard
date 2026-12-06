/**
 * The notifier's module functions (18 "Writes", 11 "Index subgraph API"):
 * the index subgraph reads `notifications` and writes it only through these.
 * The factory hands the module its write handle (Q30).
 */
import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import type { IRelationalQueryBuilder } from "@powerhousedao/shared/processors";
import { sql, type ExpressionBuilder, type Selectable } from "kysely";
import { systemClock, type Clock } from "../shared/index.js";
import type { NotifierEngine } from "./engine.js";
import type { DB, NotificationsTable } from "./schema.js";

/** The caller's inbox in one workspace: only rows of `driveIds` are theirs to see. */
export type InboxScope = {
  workspaceId: string;
  address: string;
  driveIds: readonly string[];
};

export type InboxFilterArgs = {
  /** Type names as stored (lower case). */
  types?: readonly string[] | null;
  projectIds?: readonly string[] | null;
  includeRead: boolean;
  includeSnoozed: boolean;
};

export type InboxPageArgs = {
  filter?: InboxFilterArgs | null;
  first: number;
  after?: string | null;
};

export type InboxRows = {
  rows: Selectable<NotificationsTable>[];
  endCursor: string | null;
  hasMore: boolean;
};

export type InboxTotals = { unread: number; newestCreatedAt: Date | null };

/** Jobs the notifier failed on and can still retry, for "Notifications are paused" (11 "How the notifier works"). */
export type NotifierStatus = {
  paused: boolean;
  count: number;
  error: string | null;
  at: Date | null;
};

/** A document whose sync status is ERROR (R5); `since` only when the platform says when it began. */
export type StuckDocument = { documentId: string; since?: Date };

const DAY_MS = 24 * 60 * 60 * 1000;
const CHUNK = 1000;

let started:
  | { db: IRelationalDb<DB>; engine: NotifierEngine; clock: Clock }
  | undefined;
const listeners = new Set<
  (workspaceId: string, addresses: readonly string[]) => void
>();
let stopForwarding: (() => void) | undefined;
let lister: (() => Promise<StuckDocument[]>) | undefined;

/** Called by the factory with the namespace's write handle. */
export function startNotifierStore(
  db: IRelationalDb<DB>,
  engine: NotifierEngine,
  clock: Clock,
): void {
  stopForwarding?.();
  started = { db, engine, clock };
  stopForwarding = engine.onChanged((workspaceId, addresses) =>
    emit(workspaceId, addresses),
  );
}

export function stopNotifierStore(): void {
  stopForwarding?.();
  stopForwarding = undefined;
  started = undefined;
}

function emit(workspaceId: string, addresses: readonly string[]): void {
  for (const listener of listeners) listener(workspaceId, addresses);
}

const clockNow = () => (started?.clock ?? systemClock).now();

/** The notifier's clock, for the subgraph's checks of `until` (the clock seam of 16 "Shared harnesses"). */
export const notifierNow = clockNow;

function writer() {
  if (!started) throw new Error("The notifier has not started.");
  return started.db;
}

type Db = IRelationalQueryBuilder<DB>;

/** Not hidden by a snooze that hasn't ended. */
const notSnoozed =
  (now: Date) => (eb: ExpressionBuilder<DB, "notifications">) =>
    eb.or([eb("snoozed_until", "is", null), eb("snoozed_until", "<=", now)]);

function visible(db: Db, scope: InboxScope) {
  return db
    .selectFrom("notifications")
    .where("workspace_id", "=", scope.workspaceId)
    .where("address", "=", scope.address.toLowerCase())
    .where(
      "drive_id",
      "in",
      scope.driveIds.length > 0 ? [...scope.driveIds] : [""],
    )
    .where("deleted_at", "is", null);
}

/** `created_at`, or `snoozed_until` when later: a woken item returns at the top. */
const sortAt = sql<Date>`greatest(created_at, coalesce(snoozed_until, created_at))`;

const encode = (at: Date, id: string) =>
  Buffer.from(`${new Date(at).toISOString()}|${id}`).toString("base64url");

function decode(cursor: string): { at: string; id: string } | undefined {
  try {
    const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
    return at && id && !Number.isNaN(Date.parse(at)) ? { at, id } : undefined;
  } catch {
    return undefined;
  }
}

/** Newest first by `created_at` or `snoozed_until`, whichever is later; keyset-paged. */
export async function inboxPage(
  db: Db,
  scope: InboxScope,
  args: InboxPageArgs,
): Promise<InboxRows> {
  const now = clockNow();
  const filter = args.filter;
  let query = visible(db, scope).selectAll().select(sortAt.as("sort_at"));
  if (filter?.types?.length)
    query = query.where("type", "in", [...filter.types]);
  if (filter?.projectIds?.length)
    query = query.where("project_id", "in", [...filter.projectIds]);
  if (filter && !filter.includeRead) query = query.where("read_at", "is", null);
  if (!filter || !filter.includeSnoozed) query = query.where(notSnoozed(now));
  const cursor = args.after ? decode(args.after) : undefined;
  if (cursor)
    query = query.where(
      sql<boolean>`(greatest(created_at, coalesce(snoozed_until, created_at)), id) < (${cursor.at}::timestamptz, ${cursor.id})`,
    );
  const rows = await query
    .orderBy(
      sql`greatest(created_at, coalesce(snoozed_until, created_at))`,
      "desc",
    )
    .orderBy("id", "desc")
    .limit(args.first + 1)
    .execute();
  const page = rows.slice(0, args.first);
  const last = page.at(-1);
  return {
    rows: page.map(({ sort_at: _, ...row }) => row),
    endCursor: last ? encode(last.sort_at, last.id) : null,
    hasMore: rows.length > args.first,
  };
}

/** The unread count (unread, not snoozed, not deleted, still visible) and the newest `created_at`. */
export async function inboxCount(
  db: Db,
  scope: InboxScope,
): Promise<InboxTotals> {
  const now = clockNow();
  const unread = await visible(db, scope)
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("read_at", "is", null)
    .where(notSnoozed(now))
    .executeTakeFirstOrThrow();
  const newest = await visible(db, scope)
    .select((eb) => eb.fn.max("created_at").as("newest"))
    .where(notSnoozed(now))
    .executeTakeFirstOrThrow();
  return {
    unread: Number(unread.count),
    newestCreatedAt: newest.newest ? new Date(newest.newest) : null,
  };
}

function own(caller: string, workspaceId: string) {
  return writer()
    .updateTable("notifications")
    .where("workspace_id", "=", workspaceId)
    .where("address", "=", caller.toLowerCase())
    .where("deleted_at", "is", null);
}

async function count(
  caller: string,
  workspaceId: string,
  run: () => Promise<{ numUpdatedRows: bigint }[]>,
): Promise<number> {
  const changed = (await run()).reduce(
    (sum, result) => sum + Number(result.numUpdatedRows),
    0,
  );
  if (changed > 0) emit(workspaceId, [caller.toLowerCase()]);
  return changed;
}

const chunks = <T>(items: readonly T[]) =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
    items.slice(i * CHUNK, (i + 1) * CHUNK),
  );

export function setRead(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
  read: boolean,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const q = own(caller, workspaceId).where("id", "in", [...ids]);
    return q
      .set({ read_at: read ? clockNow() : null })
      .where("read_at", read ? "is" : "is not", null)
      .execute();
  });
}

export function markAllRead(
  caller: string,
  workspaceId: string,
  filter: InboxFilterArgs | null | undefined,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const now = clockNow();
    let q = own(caller, workspaceId).where("read_at", "is", null);
    if (filter?.types?.length) q = q.where("type", "in", [...filter.types]);
    if (filter?.projectIds?.length)
      q = q.where("project_id", "in", [...filter.projectIds]);
    if (!filter?.includeSnoozed) q = q.where(notSnoozed(now));
    return q.set({ read_at: now }).execute();
  });
}

/** Hides items until `until` and marks them unread; `null` unsnoozes. */
export function snooze(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
  until: Date | null,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const q = own(caller, workspaceId).where("id", "in", [...ids]);
    return until
      ? q.set({ snoozed_until: until, read_at: null }).execute()
      : q
          .set({ snoozed_until: null })
          .where("snoozed_until", "is not", null)
          .execute();
  });
}

/** Delete is soft, so a redelivered operation can't bring the row back. */
export function deleteByIds(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
): Promise<number> {
  return count(caller, workspaceId, () =>
    own(caller, workspaceId)
      .where("id", "in", [...ids])
      .set({ deleted_at: clockNow() })
      .execute(),
  );
}

export function deleteWhere(
  caller: string,
  workspaceId: string,
  kind: "READ" | "COMPLETED_TICKETS",
  completedTicketIds: readonly string[],
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const now = clockNow();
    if (kind === "READ")
      return own(caller, workspaceId)
        .where("read_at", "is not", null)
        .set({ deleted_at: now })
        .execute();
    const results = [];
    for (const ids of chunks(completedTicketIds))
      results.push(
        ...(await own(caller, workspaceId)
          .where("ticket_id", "in", ids)
          .set({ deleted_at: now })
          .execute()),
      );
    return results;
  });
}

/** Deletes every notification a removed member holds in a workspace (04 "Removing a member"). */
export async function deleteNotificationsOf(
  workspaceId: string,
  address: string,
): Promise<void> {
  if (!started) return;
  await own(address, workspaceId).set({ deleted_at: clockNow() }).execute();
  emit(workspaceId, [address.toLowerCase()]);
}

/** Calls `listener` after a commit that changes `addresses`' rows in a workspace. */
export function onInboxChanged(
  listener: (workspaceId: string, addresses: readonly string[]) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether `address` is an owner or admin of the workspace, by the rosters the notifier follows. */
async function isAdmin(workspaceId: string, address: string): Promise<boolean> {
  if (!started) throw new Error("The notifier has not started.");
  const { access } = started.engine;
  // The last workspace the notifier stored, however old: this is read while it can't read documents.
  const workspace = await access.knownWorkspace(workspaceId);
  return (
    !!workspace &&
    (await access.admins(workspace)).includes(address.toLowerCase())
  );
}

/**
 * The failed jobs of the workspace its admins see, or null for anyone else.
 * A job whose workspace couldn't be told shows to nobody.
 */
export async function notifierStatus(
  workspaceId: string,
  caller: string,
): Promise<NotifierStatus | null> {
  if (!(await isAdmin(workspaceId, caller))) return null;
  const db = writer();
  const mine = (eb: ExpressionBuilder<DB, "notifier_errors">) =>
    eb.and([eb("entry", "is not", null), eb("workspace_id", "=", workspaceId)]);
  const { count } = await db
    .selectFrom("notifier_errors")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where(mine)
    .executeTakeFirstOrThrow();
  const latest = await db
    .selectFrom("notifier_errors")
    .select(["error", "at"])
    .where(mine)
    .orderBy("at", "desc")
    .limit(1)
    .executeTakeFirst();
  return {
    paused: Number(count) > 0,
    count: Number(count),
    error: latest?.error ?? null,
    at: latest ? new Date(latest.at) : null,
  };
}

/** Reprocesses the failed jobs of a workspace for an admin; null for anyone else. */
export async function retryNotifier(
  workspaceId: string,
  caller: string,
): Promise<{ retried: number; failed: number } | null> {
  if (!started) throw new Error("The notifier has not started.");
  const { engine } = started;
  if (!(await isAdmin(workspaceId, caller))) return null;
  return engine.retry(workspaceId);
}

/** One of the caller's own rows by id, hidden or snoozed or not; undefined when it isn't theirs or is deleted. */
export async function inboxRow(
  db: Db,
  scope: InboxScope,
  id: string,
): Promise<Selectable<NotificationsTable> | undefined> {
  return visible(db, scope).selectAll().where("id", "=", id).executeTakeFirst();
}

/** The notifier's write handle, for the move's export and import; undefined when the notifier isn't started. */
export function notifierDb(): IRelationalDb<DB> | undefined {
  return started?.db;
}

/** Deleted rows after 30 days, all rows after 180, failed-job rows after 30 (11 "How the notifier works"). */
export async function purgeNotifications(now: Date): Promise<void> {
  if (!started) return;
  const db = started.db;
  await db
    .deleteFrom("notifier_errors")
    .where("at", "<", new Date(now.getTime() - 30 * DAY_MS))
    .execute();
  await db
    .deleteFrom("notifications")
    .where((eb) =>
      eb.or([
        eb("deleted_at", "<", new Date(now.getTime() - 30 * DAY_MS)),
        eb("created_at", "<", new Date(now.getTime() - 180 * DAY_MS)),
      ]),
    )
    .execute();
}

/** The subgraph hands the notifier the documents whose sync is in ERROR (R5). */
export function setStuckDocumentLister(
  next: (() => Promise<StuckDocument[]>) | undefined,
): void {
  lister = next;
}

export async function stuckDocuments(): Promise<StuckDocument[]> {
  return lister ? lister() : [];
}
