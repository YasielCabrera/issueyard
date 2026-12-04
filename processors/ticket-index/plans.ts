/**
 * Rows for a plan document: `plans`, `plan_revisions`, `plan_attachments`
 * and the plan events of `activity` (07, 03 "Index tables").
 */
import type { OperationWithContext } from "document-model";
import {
  PLAN_EDIT_WINDOW_MS,
  planActivityFor,
  type ActivityEntry,
} from "../../packages/activity/src/index.js";
import {
  actionType,
  applied,
  globalStateOf,
  inputOf,
  operationTime,
  signedByBot,
  signerOf,
  type BotKeys,
} from "../shared/index.js";
import type { IndexDb } from "./projection.js";

const ATTACHMENT_REF = /attachment:\/\/v\d+:[0-9a-zA-Z]+/g;

type PlanComment = {
  parentId?: string | null;
  deletedAt?: string | null;
  resolvedAt?: string | null;
};

type PlanGlobal = {
  ticketId: string;
  number: number | null;
  title: string;
  body: string;
  revision: number;
  revisionId: string;
  reviewStatus: string;
  status: string;
  comments: PlanComment[];
  updatedAt: string;
};

export type PlanIndexContext = {
  driveId: string;
  bot: BotKeys;
  /** Ids of the ticket's attachments whose refs are in `refs`. */
  attachmentIds(refs: readonly string[]): Promise<string[]>;
  /** The agent that signs with this app key, from the `agents` table. */
  agentId(appKey: string | null): Promise<string | null>;
};

export function openCommentCount(comments: readonly PlanComment[]): number {
  return comments.filter(
    (comment) =>
      comment.parentId == null &&
      comment.deletedAt == null &&
      comment.resolvedAt == null,
  ).length;
}

/** The `attachment://` refs a plan body uses (07 "Attachments"). */
export function attachmentRefs(body: string): string[] {
  return [...new Set(body.match(ATTACHMENT_REF) ?? [])];
}

/** The plan rows of one operation. A redelivery at or below the head is a no-op. */
export async function indexPlan(
  db: IndexDb,
  entry: OperationWithContext,
  context: PlanIndexContext,
): Promise<void> {
  const id = entry.context.documentId;
  const before = await db
    .selectFrom("plans")
    .select(["head_operation_index", "revision"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (before && entry.operation.index <= before.head_operation_index) return;
  const state = globalStateOf<PlanGlobal>(entry);
  if (!state?.ticketId) return;
  const { driveId } = context;
  const type = actionType(entry);
  const input = inputOf<Record<string, unknown>>(entry);
  const at = operationTime(entry);
  const signer = signerOf(entry);
  const isBot = signedByBot(signer, context.bot, at);
  const agentId = isBot ? null : await context.agentId(signer.appKey);
  const actor = {
    kind: isBot ? "BOT" : agentId ? "AGENT" : "HUMAN",
    address: signer.address,
    agentId,
    label: typeof input.actorLabel === "string" ? input.actorLabel : null,
  };
  const ok = applied(entry);
  const contentChanged =
    ok &&
    (type === "INIT_PLAN" ||
      (before !== undefined && state.revision !== before.revision));
  const events = planActivityFor({
    type,
    input,
    contentChanged,
    failed: !ok,
  });
  const base = {
    driveId,
    ticketId: state.ticketId,
    planId: id,
    operationId: entry.operation.id,
    actor,
    at,
  };

  if (!ok) {
    // An edit that lost after sync (07 "Edits that lose after sync").
    for (const event of events) await writeActivity(db, base, event);
    return;
  }

  const values = {
    id,
    drive_id: driveId,
    ticket_id: state.ticketId,
    number: state.number,
    title: state.title,
    review_status: state.reviewStatus,
    status: state.status,
    revision: state.revision,
    open_comment_count: openCommentCount(state.comments ?? []),
    updated_at: state.updatedAt || at.toISOString(),
    head_operation_index: entry.operation.index,
  };
  await db
    .insertInto("plans")
    .values(values)
    .onConflict((oc) => oc.column("id").doUpdateSet(values))
    .execute();

  if (contentChanged)
    await db
      .insertInto("plan_revisions")
      .values({
        plan_id: id,
        revision: state.revision,
        drive_id: driveId,
        revision_id: state.revisionId,
        title: state.title,
        body: state.body,
        actor_kind: actor.kind,
        actor_address: actor.address,
        agent_id: actor.agentId,
        at,
        operation_id: entry.operation.id,
        restored_from:
          typeof input.restoredFromRevision === "number"
            ? input.restoredFromRevision
            : null,
      })
      .onConflict((oc) => oc.columns(["plan_id", "revision"]).doNothing())
      .execute();

  if (contentChanged) await indexAttachments(db, id, state, context);
  for (const event of events)
    if (event.type === "plan_edited") await writeEdited(db, base, event);
    else await writeActivity(db, base, event);
  await refreshTicketPlanCounts(db, state.ticketId);
}

async function indexAttachments(
  db: IndexDb,
  planId: string,
  state: PlanGlobal,
  context: PlanIndexContext,
) {
  const refs = attachmentRefs(state.body ?? "");
  const ids = refs.length ? await context.attachmentIds(refs) : [];
  await db
    .deleteFrom("plan_attachments")
    .where("plan_id", "=", planId)
    .execute();
  if (ids.length)
    await db
      .insertInto("plan_attachments")
      .values(
        ids.map((attachmentId) => ({
          plan_id: planId,
          ticket_id: state.ticketId,
          attachment_id: attachmentId,
          drive_id: context.driveId,
        })),
      )
      .execute();
}

/**
 * Every row of a deleted plan, its activity included (03 "Index tables").
 * The ticket's `plan_deleted` entry comes later, from `UNREGISTER_PLAN`.
 */
export async function deletePlanRows(
  db: IndexDb,
  planId: string,
): Promise<void> {
  const plan = await db
    .selectFrom("plans")
    .select("ticket_id")
    .where("id", "=", planId)
    .executeTakeFirst();
  await db
    .deleteFrom("plan_attachments")
    .where("plan_id", "=", planId)
    .execute();
  await db.deleteFrom("plan_revisions").where("plan_id", "=", planId).execute();
  await db.deleteFrom("activity").where("plan_id", "=", planId).execute();
  await db.deleteFrom("plans").where("id", "=", planId).execute();
  if (plan) await refreshTicketPlanCounts(db, plan.ticket_id);
}

/** Open comments over the ticket's plans, from the `plans` rows. */
export async function openPlanComments(
  db: IndexDb,
  ticketId: string,
): Promise<number> {
  const row = await db
    .selectFrom("plans")
    .select((eb) => eb.fn.sum<number>("open_comment_count").as("open"))
    .where("ticket_id", "=", ticketId)
    .executeTakeFirst();
  return Number(row?.open ?? 0);
}

async function refreshTicketPlanCounts(db: IndexDb, ticketId: string) {
  await db
    .updateTable("tickets")
    .set({ open_plan_comment_count: await openPlanComments(db, ticketId) })
    .where("id", "=", ticketId)
    .execute();
}

type Base = {
  driveId: string;
  ticketId: string;
  planId: string;
  operationId: string;
  actor: {
    kind: string;
    address: string | null;
    agentId: string | null;
    label: string | null;
  };
  at: Date;
};

/** Content edits by one actor to one plan within five minutes stay one row (07). */
async function writeEdited(db: IndexDb, base: Base, event: ActivityEntry) {
  const recent = await db
    .selectFrom("activity")
    .select("id")
    .where("plan_id", "=", base.planId)
    .where("type", "=", "plan_edited")
    .where("actor_kind", "=", base.actor.kind)
    .where((eb) =>
      base.actor.address === null
        ? eb("actor_address", "is", null)
        : eb("actor_address", "=", base.actor.address),
    )
    .where((eb) =>
      base.actor.agentId === null
        ? eb("agent_id", "is", null)
        : eb("agent_id", "=", base.actor.agentId),
    )
    .where("at", ">=", new Date(base.at.getTime() - PLAN_EDIT_WINDOW_MS))
    .where("at", "<=", base.at)
    .orderBy("at", "desc")
    .executeTakeFirst();
  if (recent) {
    await db
      .updateTable("activity")
      .set({ at: base.at })
      .where("id", "=", recent.id)
      .execute();
    return;
  }
  await writeActivity(db, base, event);
}

async function writeActivity(db: IndexDb, base: Base, event: ActivityEntry) {
  await db
    .insertInto("activity")
    .values({
      id: `${base.operationId}:${event.type}`,
      drive_id: base.driveId,
      ticket_id: base.ticketId,
      plan_id: base.planId,
      operation_id: base.operationId,
      type: event.type,
      actor_kind: base.actor.kind,
      actor_address: base.actor.address,
      agent_id: base.actor.agentId,
      agent_call_id: null,
      actor_label: base.actor.label,
      at: base.at,
      summary: JSON.stringify(event.summary),
    })
    .onConflict((oc) => oc.column("id").doNothing())
    .execute();
}
