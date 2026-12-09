/**
 * `ticketPlans`, `planRevisions` and `planActivity` (18, M4).
 */
import { familyOfType } from "../../packages/activity/src/index.js";
import { invalid, limit, notFound } from "./errors.js";
import { readable, type IndexReader, type Scope } from "./reads.js";

function charDelta(before: string, after: string) {
  let prefix = 0;
  const end = Math.min(before.length, after.length);
  while (prefix < end && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix += 1;
  return {
    charsRemoved: before.length - prefix - suffix,
    charsAdded: after.length - prefix - suffix,
  };
}

async function readablePlan(db: IndexReader, scope: Scope, planId: string) {
  return db
    .selectFrom("plans")
    .selectAll()
    .where("id", "=", planId)
    .where(readable(scope, "plans", "id"))
    .executeTakeFirst();
}

export async function ticketPlans(
  db: IndexReader,
  scope: Scope,
  args: { ticketId: string; includeArchived: boolean },
) {
  const ticket = await db
    .selectFrom("tickets")
    .select("id")
    .where("id", "=", args.ticketId)
    .where(readable(scope, "tickets", "id"))
    .executeTakeFirst();
  if (!ticket) return notFound("ticket");
  let query = db
    .selectFrom("plans")
    .selectAll()
    .where("ticket_id", "=", args.ticketId)
    .where(readable(scope, "plans", "id"))
    .orderBy("number");
  if (!args.includeArchived) query = query.where("status", "=", "ACTIVE");
  const plans = await query.execute();
  const attachments = plans.length
    ? await db
        .selectFrom("plan_attachments")
        .select(["plan_id", "attachment_id"])
        .where(
          "plan_id",
          "in",
          plans.map((plan) => plan.id),
        )
        .execute()
    : [];
  return plans.map((plan) => ({
    id: plan.id,
    ticketId: plan.ticket_id,
    number: plan.number,
    title: plan.title,
    reviewStatus: plan.review_status,
    status: plan.status,
    revision: plan.revision,
    openCommentCount: plan.open_comment_count,
    updatedAt: plan.updated_at,
    attachmentIds: attachments
      .filter((row) => row.plan_id === plan.id)
      .map((row) => row.attachment_id),
  }));
}

export async function planRevisions(
  db: IndexReader,
  scope: Scope,
  args: {
    planId: string;
    revision?: number | null;
    withBody: boolean;
    first: number;
    after?: string | null;
  },
) {
  limit("first", args.first, 50);
  const plan = await readablePlan(db, scope, args.planId);
  if (!plan) return notFound("plan");
  let query = db
    .selectFrom("plan_revisions")
    .selectAll()
    .where("plan_id", "=", args.planId)
    .orderBy("revision", "desc");
  if (args.revision != null)
    query = query.where("revision", "=", args.revision);
  if (args.after) query = query.where("revision", "<", Number(args.after));
  const rows = await query.limit(args.first + 1).execute();
  const page = rows.slice(0, args.first);
  const previousNumbers = page
    .map((row) => row.revision - 1)
    .filter((revision) => revision > 0);
  const previous = previousNumbers.length
    ? await db
        .selectFrom("plan_revisions")
        .select(["revision", "title", "body"])
        .where("plan_id", "=", args.planId)
        .where("revision", "in", previousNumbers)
        .execute()
    : [];
  const before = new Map(previous.map((row) => [row.revision, row]));
  return {
    rows: page.map((row) => {
      const prior = before.get(row.revision - 1);
      const title = charDelta(prior?.title ?? "", row.title);
      const body = charDelta(prior?.body ?? "", row.body);
      return {
        revision: row.revision,
        revisionId: row.revision_id,
        title: row.title,
        body: args.withBody ? row.body : null,
        charsAdded: title.charsAdded + body.charsAdded,
        charsRemoved: title.charsRemoved + body.charsRemoved,
        actor: {
          kind: row.actor_kind,
          address: row.actor_address,
          agentId: row.agent_id,
          label: null,
        },
        at: row.at,
        operationId: row.operation_id,
        restoredFrom: row.restored_from,
      };
    }),
    endCursor: page.at(-1) ? String(page.at(-1)!.revision) : null,
    hasMore: rows.length > args.first,
  };
}

export async function planActivity(
  db: IndexReader,
  scope: Scope,
  args: {
    ticketId?: string | null;
    planId?: string | null;
    first: number;
    after?: string | null;
  },
) {
  limit("first", args.first, 100);
  if (!args.ticketId && !args.planId)
    return invalid("ticketId", "Name a ticket or a plan.");
  if (args.planId && !(await readablePlan(db, scope, args.planId)))
    return notFound("plan");
  if (args.ticketId) {
    const ticket = await db
      .selectFrom("tickets")
      .select("id")
      .where("id", "=", args.ticketId)
      .where(readable(scope, "tickets", "id"))
      .executeTakeFirst();
    if (!ticket) return notFound("ticket");
  }
  let query = db
    .selectFrom("activity")
    .innerJoin("tickets", "tickets.id", "activity.ticket_id")
    .leftJoin("plans", "plans.id", "activity.plan_id")
    .select([
      "activity.id",
      "activity.ticket_id",
      "activity.plan_id",
      "activity.operation_id",
      "activity.type",
      "activity.actor_kind",
      "activity.actor_address",
      "activity.agent_id",
      "activity.actor_label",
      "activity.at",
      "activity.summary",
      "tickets.key as ticket_key",
      "tickets.title as ticket_title",
      "plans.number as plan_number",
    ])
    .where(readable(scope, "tickets", "id"))
    .orderBy("activity.at", "desc")
    .orderBy("activity.id", "desc");
  if (args.ticketId)
    query = query.where("activity.ticket_id", "=", args.ticketId);
  if (args.planId) query = query.where("activity.plan_id", "=", args.planId);
  if (args.after) {
    const [at, id] = args.after.split("|");
    query = query.where((eb) =>
      eb.or([
        eb("activity.at", "<", new Date(at)),
        eb.and([
          eb("activity.at", "=", new Date(at)),
          eb("activity.id", "<", id),
        ]),
      ]),
    );
  }
  const rows = await query.limit(args.first + 1).execute();
  const page = rows.slice(0, args.first);
  const last = page.at(-1);
  return {
    rows: page.map((row) => ({
      id: row.id,
      ticketId: row.ticket_id,
      ticketKey: row.ticket_key,
      ticketTitle: row.ticket_title,
      planId: row.plan_id,
      planNumber: row.plan_number,
      operationId: row.operation_id,
      type: row.type,
      family: familyOfType(row.type),
      actor: {
        kind: row.actor_kind,
        address: row.actor_address,
        agentId: row.agent_id,
        label: row.actor_label,
      },
      agentCallId: null,
      at: row.at,
      summary: (typeof row.summary === "string"
        ? JSON.parse(row.summary)
        : row.summary) as Record<string, unknown>,
    })),
    endCursor: last ? `${new Date(last.at).toISOString()}|${last.id}` : null,
    hasMore: rows.length > args.first,
  };
}
