/**
 * The SQL of 02 "Allocator protocol". Every function here commits in one
 * transaction, so a redelivery, a second processor instance or a crash
 * between two steps ends in the same rows.
 */
import type { Kysely, Transaction } from "kysely";
import type { AllocatorDB, IssueNumbersTable } from "./schema.js";

export type AllocatorDb = Kysely<AllocatorDB>;
type Trx = Transaction<AllocatorDB>;

/** Deleted workspaces keep their slug this long after `released_at`. */
export const SLUG_HOLD_MS = 30 * 24 * 60 * 60 * 1000;

export type RefusalCode = "DUPLICATE_KEY" | "KEY_FIXED" | "SLUG_TAKEN";

export class AllocatorRefusal extends Error {
  readonly code: RefusalCode;

  constructor(code: RefusalCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A dispatch the allocator owes an issue: `ASSIGN_NUMBER`, or `RENUMBER` when `replaces` is set. */
export type NumberDispatch = {
  issueId: string;
  projectId: string;
  number: number;
  replaces: number | null;
};

/** `RAISE_NUMBER_FLOOR {floor}` owed to a project document. */
export type FloorDispatch = { projectId: string; floor: number };

export type Taken = NumberDispatch & {
  /** The row was inserted now; false when an earlier call took the number. */
  fresh: boolean;
  /** The project's first number: the floor goes to 1 with it. */
  firstFloor: FloorDispatch | null;
};

/**
 * Locks the project's counter row, creating it at 1 when missing. The no-op
 * update of an existing row takes its row lock in the same statement.
 */
function lockCounter(trx: Trx, projectId: string) {
  return trx
    .insertInto("project_counters")
    .values({ project_id: projectId, next_number: 1, floor: 0, shown_floor: 0 })
    .onConflict((oc) =>
      oc.column("project_id").doUpdateSet((eb) => ({
        project_id: eb.ref("excluded.project_id"),
      })),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** The claim of 02 "Processor instances", inside the transaction that does the work. */
async function claimIn(trx: Trx, operationId: string, now: Date) {
  const inserted = await trx
    .insertInto("allocator_claims")
    .values({ operation_id: operationId, claimed_at: now })
    .onConflict((oc) => oc.column("operation_id").doNothing())
    .returning("operation_id")
    .executeTakeFirst();
  return inserted !== undefined;
}

async function activeRow(
  trx: Trx,
  issueId: string,
  projectId: string,
): Promise<IssueNumbersTable | undefined> {
  return trx
    .selectFrom("issue_numbers")
    .selectAll()
    .where("issue_id", "=", issueId)
    .where("project_id", "=", projectId)
    .where("state", "=", "ACTIVE")
    .executeTakeFirst();
}

async function takeIn(
  trx: Trx,
  issueId: string,
  projectId: string,
  now: Date,
  replaces: number | null,
): Promise<Taken> {
  // During recovery two processors can see the same waiting issue. The
  // counter lock must cover the active-row read too, or both allocate.
  const counter = await lockCounter(trx, projectId);
  const existing = await activeRow(trx, issueId, projectId);
  if (existing)
    return {
      issueId,
      projectId,
      number: existing.number,
      replaces: existing.replaces,
      fresh: false,
      firstFloor: null,
    };
  const number = counter.next_number;
  await trx
    .updateTable("project_counters")
    .set({ next_number: number + 1, floor: Math.max(1, counter.floor) })
    .where("project_id", "=", projectId)
    .execute();
  // The floor goes to 1 with the project's first number; a later number 1
  // can't exist, because a floor of n keeps the counter above n.
  const first = number === 1;
  await trx
    .insertInto("issue_numbers")
    .values({
      project_id: projectId,
      number,
      issue_id: issueId,
      state: "ACTIVE",
      assigned_at: now,
      dispatched_at: null,
      replaces,
    })
    .execute();
  return {
    issueId,
    projectId,
    number,
    replaces,
    fresh: true,
    firstFloor: first ? { projectId, floor: 1 } : null,
  };
}

/**
 * Step 1 of "Taking a number": the `ACTIVE` row for (issue, project) is the
 * idempotency key, and the counter row's lock orders concurrent takers. With
 * `claimId`, the trigger's claim commits with the number, and null means
 * another instance or delivery answered it.
 */
export function takeNumber(
  db: AllocatorDb,
  issueId: string,
  projectId: string,
  now: Date,
  claimId?: string,
): Promise<Taken | null> {
  return db.transaction().execute(async (trx) => {
    if (claimId !== undefined && !(await claimIn(trx, claimId, now)))
      return null;
    return takeIn(trx, issueId, projectId, now, null);
  });
}

/** One number per issue id, in the order given, in one transaction (github-sync's import). */
export function reserveNumbers(
  db: AllocatorDb,
  projectId: string,
  issueIds: readonly string[],
  now: Date,
): Promise<Taken[]> {
  return db.transaction().execute(async (trx) => {
    const taken: Taken[] = [];
    for (const issueId of issueIds)
      taken.push(await takeIn(trx, issueId, projectId, now, null));
    return taken;
  });
}

export function lookupNumber(
  db: AllocatorDb,
  projectId: string,
  number: number,
): Promise<IssueNumbersTable | undefined> {
  return db
    .selectFrom("issue_numbers")
    .selectAll()
    .where("project_id", "=", projectId)
    .where("number", "=", number)
    .executeTakeFirst();
}

/**
 * Reserves `key` for the project. A project that already holds another key
 * changes it, which is refused once the project's first number is taken; the
 * counter row's lock keeps the change and the first number from interleaving.
 */
export function reserveKey(
  db: AllocatorDb,
  workspaceId: string,
  key: string,
  projectId: string,
  now: Date,
): Promise<void> {
  const keyCi = key.toLowerCase();
  return db.transaction().execute(async (trx) => {
    const counter = await lockCounter(trx, projectId);
    const holder = await trx
      .selectFrom("key_reservations")
      .selectAll()
      .where("workspace_id", "=", workspaceId)
      .where("key_ci", "=", keyCi)
      .executeTakeFirst();
    if (holder && holder.project_id !== projectId)
      throw new AllocatorRefusal(
        "DUPLICATE_KEY",
        `Another project of the workspace holds the key ${key}.`,
      );
    if (holder) return;
    const old = await trx
      .selectFrom("key_reservations")
      .select("key_ci")
      .where("workspace_id", "=", workspaceId)
      .where("project_id", "=", projectId)
      .executeTakeFirst();
    if (old) {
      if (counter.next_number > 1 || counter.floor > 0)
        throw new AllocatorRefusal(
          "KEY_FIXED",
          "The project's first issue has a number, so its key is fixed.",
        );
      await trx
        .deleteFrom("key_reservations")
        .where("workspace_id", "=", workspaceId)
        .where("project_id", "=", projectId)
        .execute();
    }
    await trx
      .insertInto("key_reservations")
      .values({
        workspace_id: workspaceId,
        key_ci: keyCi,
        project_id: projectId,
        reserved_at: now,
      })
      .execute();
  });
}

/** Drops a project's key reservation, after a `createProject` that failed. */
export async function releaseKey(
  db: AllocatorDb,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  await db
    .deleteFrom("key_reservations")
    .where("workspace_id", "=", workspaceId)
    .where("project_id", "=", projectId)
    .execute();
}

export function reserveSlug(
  db: AllocatorDb,
  slug: string,
  workspaceId: string,
  now: Date,
): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom("slug_reservations")
      .selectAll()
      .where("slug", "=", slug)
      .forUpdate()
      .executeTakeFirst();
    if (!row) {
      await trx
        .insertInto("slug_reservations")
        .values({ slug, workspace_id: workspaceId, released_at: null })
        .execute();
      return;
    }
    const held =
      row.released_at === null ||
      now.getTime() - new Date(row.released_at).getTime() < SLUG_HOLD_MS;
    if (row.workspace_id !== workspaceId && held)
      throw new AllocatorRefusal("SLUG_TAKEN", `The slug ${slug} is taken.`);
    await trx
      .updateTable("slug_reservations")
      .set({ workspace_id: workspaceId, released_at: null })
      .where("slug", "=", slug)
      .execute();
  });
}

/** Undoes `reserveSlug` after a `createWorkspace` that failed, so the caller can retry. */
export async function dropSlug(
  db: AllocatorDb,
  slug: string,
  workspaceId: string,
): Promise<void> {
  await db
    .deleteFrom("slug_reservations")
    .where("slug", "=", slug)
    .where("workspace_id", "=", workspaceId)
    .execute();
}

/** Starts the 30-day hold of a deleted workspace's slug. */
export async function releaseSlug(
  db: AllocatorDb,
  slug: string,
  workspaceId: string,
  now: Date,
): Promise<void> {
  await db
    .updateTable("slug_reservations")
    .set({ released_at: now })
    .where("slug", "=", slug)
    .where("workspace_id", "=", workspaceId)
    .execute();
}

/** Whether a deleted workspace's slug is still held (18 `membershipStatus`). */
export async function slugHeld(
  db: AllocatorDb,
  workspaceId: string,
  now: Date,
): Promise<boolean> {
  const row = await db
    .selectFrom("slug_reservations")
    .select("released_at")
    .where("workspace_id", "=", workspaceId)
    .where("released_at", "is not", null)
    .executeTakeFirst();
  return (
    row?.released_at != null &&
    now.getTime() - new Date(row.released_at).getTime() < SLUG_HOLD_MS
  );
}

/**
 * The keeper of a duplicate (02 "Duplicate numbers"): the earlier operation
 * that gave the number, then the smaller document id.
 */
export function keeperOf(
  a: { issueId: string; at: Date },
  b: { issueId: string; at: Date },
): string {
  const diff = a.at.getTime() - b.at.getTime();
  if (diff !== 0) return diff < 0 ? a.issueId : b.issueId;
  return a.issueId < b.issueId ? a.issueId : b.issueId;
}

export type StoredNumber = {
  issueId: string;
  projectId: string;
  number: number;
  /** The timestamp of the `ASSIGN_NUMBER` or `RENUMBER` that gave the number. */
  at: Date;
};

/**
 * An `ASSIGN_NUMBER` or `RENUMBER` stored with no error, from any dispatch:
 * raises the counter above the number, inserts or confirms the issue's row,
 * and answers a duplicate with the `RENUMBER` the loser needs.
 */
export async function recordStoredNumber(
  db: AllocatorDb,
  stored: StoredNumber,
  now: Date,
): Promise<NumberDispatch | null> {
  const { issueId, projectId, number, at } = stored;
  // The common case: this allocator's own dispatch came back.
  const confirmed = await db
    .updateTable("issue_numbers")
    .set({ dispatched_at: now, assigned_at: at })
    .where("project_id", "=", projectId)
    .where("number", "=", number)
    .where("issue_id", "=", issueId)
    .where("dispatched_at", "is", null)
    .returning("number")
    .executeTakeFirst();
  if (confirmed) return null;
  return db.transaction().execute(async (trx) => {
    const counter = await lockCounter(trx, projectId);
    if (counter.next_number <= number)
      await trx
        .updateTable("project_counters")
        .set({ next_number: number + 1 })
        .where("project_id", "=", projectId)
        .execute();
    const row = await trx
      .selectFrom("issue_numbers")
      .selectAll()
      .where("project_id", "=", projectId)
      .where("number", "=", number)
      .executeTakeFirst();

    if (row?.issue_id === issueId) {
      if (row.dispatched_at === null)
        await trx
          .updateTable("issue_numbers")
          .set({ dispatched_at: now, assigned_at: at })
          .where("project_id", "=", projectId)
          .where("number", "=", number)
          .execute();
      return null;
    }

    // The issue carries this number now, so no other number of it in this
    // project is its active one.
    const retireOthers = (issue: string) =>
      trx
        .updateTable("issue_numbers")
        .set({ state: "MOVED_OUT", dispatched_at: now })
        .where("issue_id", "=", issue)
        .where("project_id", "=", projectId)
        .where("state", "=", "ACTIVE")
        .execute();

    if (!row) {
      await retireOthers(issueId);
      await trx
        .insertInto("issue_numbers")
        .values({
          project_id: projectId,
          number,
          issue_id: issueId,
          state: "ACTIVE",
          assigned_at: at,
          dispatched_at: now,
          replaces: null,
        })
        .execute();
      return null;
    }

    const keeper = keeperOf(
      { issueId: row.issue_id, at: new Date(row.assigned_at) },
      { issueId, at },
    );
    const loser = keeper === issueId ? row.issue_id : issueId;
    const repairing = await trx
      .selectFrom("issue_numbers")
      .selectAll()
      .where("issue_id", "=", loser)
      .where("project_id", "=", projectId)
      .where("replaces", "=", number)
      .executeTakeFirst();
    if (repairing) return null;
    if (keeper === issueId) {
      await retireOthers(issueId);
      await trx
        .updateTable("issue_numbers")
        .set({
          issue_id: issueId,
          state: "ACTIVE",
          assigned_at: at,
          dispatched_at: now,
          replaces: null,
        })
        .where("project_id", "=", projectId)
        .where("number", "=", number)
        .execute();
    }
    const taken = await takeIn(trx, loser, projectId, now, number);
    return taken.fresh
      ? {
          issueId: loser,
          projectId,
          number: taken.number,
          replaces: number,
        }
      : null;
  });
}

/**
 * A dispatch the issue refused because it was superseded: the number is
 * never shown, so it is kept out of use and the dispatch is done.
 */
export async function markSuperseded(
  db: AllocatorDb,
  projectId: string,
  number: number,
  now: Date,
): Promise<void> {
  await db
    .updateTable("issue_numbers")
    .set({ state: "DELETED", dispatched_at: now })
    .where("project_id", "=", projectId)
    .where("number", "=", number)
    .where("dispatched_at", "is", null)
    .execute();
}

/** `MOVE_TO_PROJECT`: the issue's numbers in other projects become `MOVED_OUT`. */
export async function markMovedOut(
  db: AllocatorDb,
  issueId: string,
  targetProjectId: string,
): Promise<void> {
  await db
    .updateTable("issue_numbers")
    .set({ state: "MOVED_OUT" })
    .where("issue_id", "=", issueId)
    .where("project_id", "!=", targetProjectId)
    .where("state", "=", "ACTIVE")
    .execute();
}

async function raiseFloorIn(
  trx: Trx,
  projectId: string,
  number: number,
): Promise<FloorDispatch | null> {
  const counter = await lockCounter(trx, projectId);
  if (counter.floor >= number) return null;
  const floor = Math.max(counter.next_number - 1, number);
  await trx
    .updateTable("project_counters")
    .set({ floor, next_number: Math.max(counter.next_number, floor + 1) })
    .where("project_id", "=", projectId)
    .execute();
  return { projectId, floor };
}

/**
 * An issue deleted or purged: its rows become `DELETED`, and each project
 * whose floor is below a deleted number gets `RAISE_NUMBER_FLOOR {next - 1}`.
 */
export function markDeleted(
  db: AllocatorDb,
  issueId: string,
  claimId: string,
  now: Date,
): Promise<FloorDispatch[]> {
  return db.transaction().execute(async (trx) => {
    if (!(await claimIn(trx, claimId, now))) return [];
    const rows = await trx
      .updateTable("issue_numbers")
      .set({ state: "DELETED" })
      .where("issue_id", "=", issueId)
      .returning(["project_id", "number"])
      .execute();
    const highest = new Map<string, number>();
    for (const row of rows)
      highest.set(
        row.project_id,
        Math.max(highest.get(row.project_id) ?? 0, row.number),
      );
    const floors: FloorDispatch[] = [];
    for (const [projectId, number] of highest) {
      const floor = await raiseFloorIn(trx, projectId, number);
      if (floor) floors.push(floor);
    }
    return floors;
  });
}

/** A number no document will carry, as for a deletion (`ProjectMismatch`). */
export function raiseFloorFor(
  db: AllocatorDb,
  projectId: string,
  number: number,
): Promise<FloorDispatch | null> {
  return db
    .transaction()
    .execute((trx) => raiseFloorIn(trx, projectId, number));
}

/**
 * The project document's `numberFloor`, as an operation on it shows: the
 * sweep stops asking for a floor the document holds, and a floor another
 * owner raised keeps this counter above it.
 */
export function observeFloor(
  db: AllocatorDb,
  projectId: string,
  numberFloor: number,
): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const counter = await lockCounter(trx, projectId);
    await trx
      .updateTable("project_counters")
      .set({
        shown_floor: Math.max(counter.shown_floor, numberFloor),
        floor: Math.max(counter.floor, numberFloor),
        next_number: Math.max(counter.next_number, numberFloor + 1),
      })
      .where("project_id", "=", projectId)
      .execute();
  });
}

/** Rows whose dispatch is not stored yet and is older than `before`. */
export async function pendingNumbers(
  db: AllocatorDb,
  before: Date,
  projectId?: string,
): Promise<NumberDispatch[]> {
  let query = db
    .selectFrom("issue_numbers")
    .select(["issue_id", "project_id", "number", "replaces"])
    .where("dispatched_at", "is", null)
    .where("state", "=", "ACTIVE")
    .where("assigned_at", "<", before);
  if (projectId) query = query.where("project_id", "=", projectId);
  const rows = await query.orderBy("number").execute();
  return rows.map((row) => ({
    issueId: row.issue_id,
    projectId: row.project_id,
    number: row.number,
    replaces: row.replaces,
  }));
}

/** Floors the allocator asked for that the project document doesn't show yet. */
export async function pendingFloors(
  db: AllocatorDb,
  projectId?: string,
): Promise<FloorDispatch[]> {
  let query = db
    .selectFrom("project_counters")
    .select(["project_id", "floor"])
    .whereRef("floor", ">", "shown_floor");
  if (projectId) query = query.where("project_id", "=", projectId);
  const rows = await query.execute();
  return rows.map((row) => ({ projectId: row.project_id, floor: row.floor }));
}

/** How many numbers and floors of `projectIds` the allocator took and the documents don't show yet. */
export async function undispatchedCount(
  db: AllocatorDb,
  projectIds: string[],
): Promise<number> {
  if (projectIds.length === 0) return 0;
  const numbers = await db
    .selectFrom("issue_numbers")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("project_id", "in", projectIds)
    .where("dispatched_at", "is", null)
    .where("state", "=", "ACTIVE")
    .executeTakeFirstOrThrow();
  const floors = await db
    .selectFrom("project_counters")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("project_id", "in", projectIds)
    .whereRef("floor", ">", "shown_floor")
    .executeTakeFirstOrThrow();
  return Number(numbers.n) + Number(floors.n);
}

/** Deletes what a Switchboard keeps for a workspace it no longer owns: counters, numbers, reserved keys and the slug. */
export async function forgetWorkspace(
  db: AllocatorDb,
  workspaceId: string,
  projectIds: string[],
  slug: string,
): Promise<void> {
  if (projectIds.length > 0) {
    await db
      .deleteFrom("issue_numbers")
      .where("project_id", "in", projectIds)
      .execute();
    await db
      .deleteFrom("project_counters")
      .where("project_id", "in", projectIds)
      .execute();
  }
  await db
    .deleteFrom("key_reservations")
    .where("workspace_id", "=", workspaceId)
    .execute();
  await dropSlug(db, slug, workspaceId);
}

export async function recordError(
  db: AllocatorDb,
  documentId: string,
  error: string,
  now: Date,
): Promise<void> {
  await db
    .insertInto("allocator_errors")
    .values({ document_id: documentId, error, at: now })
    .execute();
}

/** What a rebuild reads from the documents of the workspaces this Switchboard owns. */
export type RecoverySnapshot = {
  workspaces: { id: string; slug: string }[];
  projects: {
    id: string;
    workspaceId: string;
    key: string;
    numberFloor: number;
  }[];
  issues: {
    id: string;
    projectId: string;
    number: number | null;
    /** When the number was given; the issue's creation time when unknown. */
    numberAssignedAt: Date;
    formerNumbers: { projectId: string; number: number; reason: string }[];
  }[];
  /**
   * Plan numbers the issues already carry (02 "Recovery"). Absent in a
   * snapshot that predates plans; a rebuild then leaves the plan tables empty.
   */
  plans?: {
    issueId: string;
    planId: string;
    number: number;
  }[];
  /** This Switchboard's `issue_keys` rows in state `DELETED`. */
  deletedKeys: {
    projectId: string;
    number: number;
    issueId: string;
    assignedAt: Date;
  }[];
};

/**
 * 02 "Recovery": rebuilds the counters, the number rows and the reservations
 * from documents. Returns the `RENUMBER`s two issues with one number need.
 */
export function rebuild(
  db: AllocatorDb,
  snapshot: RecoverySnapshot,
  now: Date,
): Promise<NumberDispatch[]> {
  return db.transaction().execute(async (trx) => {
    for (const table of [
      "project_counters",
      "issue_numbers",
      "plan_numbers",
      "plan_counters",
      "key_reservations",
      "slug_reservations",
    ] as const)
      await trx.deleteFrom(table).execute();

    const highest = new Map<string, number>();
    const raise = (projectId: string, number: number) =>
      highest.set(projectId, Math.max(highest.get(projectId) ?? 0, number));
    const floors = new Map<string, number>();
    for (const project of snapshot.projects) {
      floors.set(project.id, project.numberFloor);
      raise(project.id, project.numberFloor);
    }
    for (const issue of snapshot.issues) {
      if (issue.number !== null) raise(issue.projectId, issue.number);
      for (const former of issue.formerNumbers)
        raise(former.projectId, former.number);
    }
    for (const key of snapshot.deletedKeys) raise(key.projectId, key.number);
    for (const [projectId, number] of highest) {
      const floor = floors.get(projectId) ?? 0;
      await trx
        .insertInto("project_counters")
        .values({
          project_id: projectId,
          next_number: number + 1,
          floor,
          shown_floor: floor,
        })
        .execute();
    }

    const holders = new Map<
      string,
      { issueId: string; projectId: string; number: number; at: Date }[]
    >();
    for (const issue of snapshot.issues) {
      if (issue.number === null) continue;
      const slot = `${issue.projectId}\u0000${issue.number}`;
      holders.set(slot, [
        ...(holders.get(slot) ?? []),
        {
          issueId: issue.id,
          projectId: issue.projectId,
          number: issue.number,
          at: issue.numberAssignedAt,
        },
      ]);
    }
    const repairs: NumberDispatch[] = [];
    const losers: { issueId: string; projectId: string; number: number }[] = [];
    for (const claimants of holders.values()) {
      const keeper = claimants.reduce((a, b) =>
        keeperOf(a, b) === a.issueId ? a : b,
      );
      await trx
        .insertInto("issue_numbers")
        .values({
          project_id: keeper.projectId,
          number: keeper.number,
          issue_id: keeper.issueId,
          state: "ACTIVE",
          assigned_at: keeper.at,
          dispatched_at: keeper.at,
          replaces: null,
        })
        .execute();
      for (const other of claimants) if (other !== keeper) losers.push(other);
    }
    const insertIfFree = async (
      row: Omit<IssueNumbersTable, "replaces" | "dispatched_at">,
    ) =>
      trx
        .insertInto("issue_numbers")
        .values({ ...row, dispatched_at: row.assigned_at, replaces: null })
        .onConflict((oc) => oc.columns(["project_id", "number"]).doNothing())
        .execute();
    for (const issue of snapshot.issues)
      for (const former of issue.formerNumbers)
        await insertIfFree({
          project_id: former.projectId,
          number: former.number,
          issue_id: issue.id,
          state: "MOVED_OUT",
          assigned_at: issue.numberAssignedAt,
        });
    for (const key of snapshot.deletedKeys)
      await insertIfFree({
        project_id: key.projectId,
        number: key.number,
        issue_id: key.issueId,
        state: "DELETED",
        assigned_at: key.assignedAt,
      });
    for (const loser of losers) {
      const taken = await takeIn(
        trx,
        loser.issueId,
        loser.projectId,
        now,
        loser.number,
      );
      repairs.push({
        issueId: loser.issueId,
        projectId: loser.projectId,
        number: taken.number,
        replaces: loser.number,
      });
    }

    for (const project of snapshot.projects)
      await trx
        .insertInto("key_reservations")
        .values({
          workspace_id: project.workspaceId,
          key_ci: project.key.toLowerCase(),
          project_id: project.id,
          reserved_at: now,
        })
        .onConflict((oc) => oc.columns(["workspace_id", "key_ci"]).doNothing())
        .execute();
    for (const workspace of snapshot.workspaces)
      await trx
        .insertInto("slug_reservations")
        .values({
          slug: workspace.slug,
          workspace_id: workspace.id,
          released_at: null,
        })
        .onConflict((oc) => oc.column("slug").doNothing())
        .execute();
    const nextPlan = new Map<string, number>();
    for (const plan of snapshot.plans ?? []) {
      nextPlan.set(
        plan.issueId,
        Math.max(nextPlan.get(plan.issueId) ?? 0, plan.number),
      );
      await trx
        .insertInto("plan_numbers")
        .values({
          issue_id: plan.issueId,
          number: plan.number,
          plan_id: plan.planId,
          dispatched_at: now,
        })
        .onConflict((oc) => oc.columns(["issue_id", "number"]).doNothing())
        .execute();
    }
    for (const [issueId, number] of nextPlan)
      await trx
        .insertInto("plan_counters")
        .values({ issue_id: issueId, next_number: number + 1 })
        .execute();
    return repairs;
  });
}

/** A plan number the allocator owes: `ASSIGN_PLAN_NUMBER` and `REGISTER_PLAN`. */
export type PlanTaken = {
  planId: string;
  issueId: string;
  number: number;
  /** The row was inserted now; false when an earlier call took the number. */
  fresh: boolean;
};

/**
 * The next plan number of an issue (07 "Numbering"). The plan id is the
 * idempotency key, and the counter never goes backwards, so a deleted plan's
 * number is not given again. With `claimId`, null means another instance
 * answered this trigger.
 */
export function takePlanNumber(
  db: AllocatorDb,
  planId: string,
  issueId: string,
  now: Date,
  claimId?: string,
): Promise<PlanTaken | null> {
  return db.transaction().execute(async (trx) => {
    if (claimId !== undefined && !(await claimIn(trx, claimId, now)))
      return null;
    const existing = await trx
      .selectFrom("plan_numbers")
      .selectAll()
      .where("plan_id", "=", planId)
      .executeTakeFirst();
    if (existing)
      return {
        planId,
        issueId: existing.issue_id,
        number: existing.number,
        fresh: false,
      };
    const counter = await trx
      .insertInto("plan_counters")
      .values({ issue_id: issueId, next_number: 2 })
      .onConflict((oc) =>
        oc.column("issue_id").doUpdateSet((eb) => ({
          next_number: eb("plan_counters.next_number", "+", 1),
        })),
      )
      .returning(["next_number"])
      .executeTakeFirstOrThrow();
    const number = counter.next_number - 1;
    await trx
      .insertInto("plan_numbers")
      .values({
        issue_id: issueId,
        number,
        plan_id: planId,
        dispatched_at: null,
      })
      .execute();
    return { planId, issueId, number, fresh: true };
  });
}

/** The plan's row, when this allocator has taken a number for it. */
export function planNumberOf(
  db: AllocatorDb,
  planId: string,
): Promise<PlanTaken | undefined> {
  return db
    .selectFrom("plan_numbers")
    .select(["plan_id", "issue_id", "number", "dispatched_at"])
    .where("plan_id", "=", planId)
    .executeTakeFirst()
    .then((row) =>
      row
        ? {
            planId: row.plan_id,
            issueId: row.issue_id,
            number: row.number,
            fresh: row.dispatched_at === null,
          }
        : undefined,
    );
}

/**
 * ASSIGN_PLAN_NUMBER and REGISTER_PLAN confirm the same reservation. Either
 * can arrive first, including on replay. Keep the earliest recorded receipt
 * and never let a different plan take an already allocated number.
 */
export async function recordPlanNumber(
  db: AllocatorDb,
  taken: PlanTaken,
  now: Date,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto("plan_counters")
      .values({ issue_id: taken.issueId, next_number: taken.number + 1 })
      .onConflict((oc) =>
        oc.column("issue_id").doUpdateSet((eb) => ({
          next_number: eb.fn("greatest", [
            eb.ref("plan_counters.next_number"),
            eb.lit(taken.number + 1),
          ]),
        })),
      )
      .execute();
    await trx
      .insertInto("plan_numbers")
      .values({
        issue_id: taken.issueId,
        number: taken.number,
        plan_id: taken.planId,
        dispatched_at: now,
      })
      .onConflict((oc) =>
        oc
          .columns(["issue_id", "number"])
          .doUpdateSet((eb) => ({
            dispatched_at: eb.fn.coalesce(
              "plan_numbers.dispatched_at",
              "excluded.dispatched_at",
            ),
          }))
          .where("plan_numbers.plan_id", "=", taken.planId),
      )
      .returning("plan_id")
      .executeTakeFirstOrThrow(
        () => new Error("This number already belongs to another plan."),
      );
  });
}

/** Rows whose `ASSIGN_PLAN_NUMBER` has not been stored yet. */
export async function pendingPlanNumbers(
  db: AllocatorDb,
): Promise<PlanTaken[]> {
  const rows = await db
    .selectFrom("plan_numbers")
    .select(["plan_id", "issue_id", "number"])
    .where("dispatched_at", "is", null)
    .orderBy("number")
    .execute();
  return rows.map((row) => ({
    planId: row.plan_id,
    issueId: row.issue_id,
    number: row.number,
    fresh: false,
  }));
}
