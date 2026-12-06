/**
 * `inbox`, `inboxCount`, `inboxChanged` and the notification mutations,
 * including `setAutoWatch` (18, M6; 11 "Index subgraph API"). Rows live in the
 * notifier's namespace: they are read through its query builder and written
 * only through its module functions (18 "Writes").
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import type { Selectable } from "kysely";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  Notifier,
  deleteByIds,
  deleteWhere,
  inboxCount,
  inboxPage,
  inboxRow,
  markAllRead,
  notifierNow,
  notifierStatus,
  onInboxChanged,
  retryNotifier,
  setRead,
  setStuckDocumentLister,
  snooze,
  type InboxFilterArgs,
  type InboxScope,
  type NotificationsTable,
} from "../../processors/notifier/index.js";
import * as admin from "./admin.js";
import { fail, invalid, limit, notFound } from "./errors.js";
import type { TicketLandiaSubgraph } from "./index.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import { readable, type Scope } from "./reads.js";
import {
  InboxCount,
  InboxFilter,
  InboxItem,
  InboxPage,
  NotificationBulkKind,
  NotifierStatus,
} from "./schema.js";

const required = { required: true } as const;

const MAX_PAGE = 100;
const MAX_IDS = 500;
const CHUNK = 500;

type FilterInput = {
  types?: readonly string[] | null;
  projectIds?: readonly string[] | null;
  includeRead: boolean;
  includeSnoozed: boolean;
};

/** The GraphQL filter as the notifier stores types: lower case. */
function filterOf(
  filter: FilterInput | null | undefined,
): InboxFilterArgs | undefined {
  if (!filter) return undefined;
  return {
    types: filter.types?.map((type) => type.toLowerCase()),
    projectIds: filter.projectIds,
    includeRead: filter.includeRead,
    includeSnoozed: filter.includeSnoozed,
  };
}

function inboxScope(scope: Scope): InboxScope {
  return {
    workspaceId: scope.workspaceId,
    address: scope.viewer,
    driveIds: scope.drives.map((drive) => drive.driveId),
  };
}

const chunks = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
    items.slice(i * CHUNK, (i + 1) * CHUNK),
  );

/** The first line of an activity summary's `excerpt`, or null. */
const excerptOf = (summary: unknown): string | null => {
  const text = (summary as { excerpt?: unknown } | null)?.excerpt;
  return typeof text === "string" && text !== "" ? text : null;
};

async function itemsOf(
  subgraph: TicketLandiaSubgraph,
  scope: Scope,
  rows: Selectable<NotificationsTable>[],
) {
  const index = subgraph.index();
  const ticketIds = [
    ...new Set(rows.flatMap((r) => (r.ticket_id ? [r.ticket_id] : []))),
  ];
  const planIds = [
    ...new Set(rows.flatMap((r) => (r.plan_id ? [r.plan_id] : []))),
  ];
  const projectIds = [
    ...new Set(rows.flatMap((r) => (r.project_id ? [r.project_id] : []))),
  ];
  const sourceIds = rows.flatMap((r) =>
    ["commented", "mentioned", "plan_commented"].includes(r.type)
      ? [r.source_operation_id]
      : [],
  );
  const tickets = new Map(
    ticketIds.length
      ? (
          await index
            .selectFrom("tickets")
            .select(["id", "key", "title", "status_id", "archived_at"])
            .where("id", "in", ticketIds)
            .where(readable(scope, "tickets", "id"))
            .execute()
        ).map((t) => [t.id, t] as const)
      : [],
  );
  const plans = new Map(
    planIds.length
      ? (
          await index
            .selectFrom("plans")
            .select(["id", "number"])
            .where("id", "in", planIds)
            .execute()
        ).map((p) => [p.id, p.number] as const)
      : [],
  );
  const keys = new Map(
    projectIds.length
      ? (
          await index
            .selectFrom("projects")
            .select(["id", "key"])
            .where("id", "in", projectIds)
            .execute()
        ).map((p) => [p.id, p.key] as const)
      : [],
  );
  const excerpts = new Map(
    sourceIds.length
      ? (
          await index
            .selectFrom("activity")
            .select(["operation_id", "summary"])
            .where("operation_id", "in", sourceIds)
            .where(readable(scope, "activity", "ticket_id"))
            .execute()
        ).map((a) => [a.operation_id, excerptOf(a.summary)] as const)
      : [],
  );
  return rows.flatMap((row) => {
    const ticket = row.ticket_id ? tickets.get(row.ticket_id) : undefined;
    if (row.ticket_id && !ticket) return [];
    return [
      {
        id: row.id,
        type: row.type.toUpperCase(),
        createdAt: new Date(row.created_at),
        readAt: row.read_at ? new Date(row.read_at) : null,
        snoozedUntil: row.snoozed_until ? new Date(row.snoozed_until) : null,
        projectId: row.project_id,
        projectKey: row.project_id ? (keys.get(row.project_id) ?? null) : null,
        ticketId: row.ticket_id,
        ticketKey: ticket?.key ?? null,
        ticketTitle: ticket?.title ?? null,
        ticketStatusId: ticket?.status_id ?? null,
        ticketArchived: !!ticket?.archived_at,
        planId: row.plan_id,
        planNumber: row.plan_id ? (plans.get(row.plan_id) ?? null) : null,
        commentId: row.comment_id,
        actor: {
          kind: row.actor_kind,
          address: row.actor_address,
          agentId: row.agent_id,
          label: row.actor_label,
        },
        payload: row.payload,
        excerpt: excerpts.get(row.source_operation_id) ?? null,
      },
    ];
  });
}

export async function inbox(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  args: {
    workspaceId: string;
    filter?: FilterInput | null;
    first: number;
    after?: string | null;
  },
) {
  limit("first", args.first, MAX_PAGE);
  if (args.first < 1) invalid("first", "first is at least 1.");
  const scope = await subgraph.scope(request, args.workspaceId);
  const page = await inboxPage(
    Notifier.query("", subgraph.relationalDb),
    inboxScope(scope),
    { filter: filterOf(args.filter), first: args.first, after: args.after },
  );
  return {
    rows: await itemsOf(subgraph, scope, page.rows),
    endCursor: page.endCursor,
    hasMore: page.hasMore,
  };
}

/** One of the caller's own items by id, for `?item=` beyond the first page; null when it isn't theirs, is deleted or hidden. */
export async function inboxItem(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  args: { workspaceId: string; id: string },
) {
  const scope = await subgraph.scope(request, args.workspaceId);
  const row = await inboxRow(
    Notifier.query("", subgraph.relationalDb),
    inboxScope(scope),
    args.id,
  );
  return row ? ((await itemsOf(subgraph, scope, [row]))[0] ?? null) : null;
}

export async function count(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
) {
  const scope = await subgraph.scope(request, workspaceId);
  return inboxCount(
    Notifier.query("", subgraph.relationalDb),
    inboxScope(scope),
  );
}

type Connection = object;
const openInbox = new WeakSet<Connection>();

/**
 * `inboxChanged`: one count per change to the caller's rows in the workspace,
 * one subscription per connection (14 §9). The scope is checked once.
 */
export function changed(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
): AsyncIterableIterator<unknown> {
  const connection: Connection =
    (request as { headers?: object } | undefined)?.headers ??
    (request as object);
  const control: { stopped: boolean; owned: boolean; wake?: () => void } = {
    stopped: false,
    owned: false,
  };
  const release = () => {
    control.stopped = true;
    if (control.owned) openInbox.delete(connection);
    control.owned = false;
    control.wake?.();
  };
  const inner = (async function* () {
    if (openInbox.has(connection))
      fail(
        "LIMIT_EXCEEDED",
        "This connection already has an inboxChanged subscription.",
        {
          argument: "inboxChanged",
          limit: 1,
        },
      );
    openInbox.add(connection);
    control.owned = true;
    let pending = false;
    let stop: (() => void) | undefined;
    try {
      const scope = await subgraph.scope(request, workspaceId);
      stop = onInboxChanged((changedWorkspace, addresses) => {
        if (
          changedWorkspace !== workspaceId ||
          !addresses.includes(scope.viewer)
        )
          return;
        pending = true;
        control.wake?.();
      });
      while (!control.stopped) {
        if (!pending)
          await new Promise<void>((resolve) => {
            control.wake = resolve;
          });
        if (control.stopped) break;
        pending = false;
        yield {
          inboxChanged: await inboxCount(
            Notifier.query("", subgraph.relationalDb),
            inboxScope(scope),
          ),
        };
      }
    } finally {
      stop?.();
      control.wake = undefined;
      if (control.owned) openInbox.delete(connection);
      control.owned = false;
    }
  })();
  return {
    next: () => inner.next(),
    return: () => {
      release();
      return inner.return(undefined);
    },
    throw: (error?: unknown) => {
      release();
      return inner.throw(error);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

function checkIds(ids: readonly string[]) {
  limit("ids", ids.length, MAX_IDS);
}

async function viewerOf(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
) {
  return (await subgraph.scope(request, workspaceId)).viewer;
}

/** The ticket ids among the caller's own rows that are now completed or canceled. */
async function completedTicketsOf(
  subgraph: TicketLandiaSubgraph,
  workspaceId: string,
  caller: string,
): Promise<string[]> {
  const own = await Notifier.query("", subgraph.relationalDb)
    .selectFrom("notifications")
    .select("ticket_id")
    .distinct()
    .where("workspace_id", "=", workspaceId)
    .where("address", "=", caller)
    .where("deleted_at", "is", null)
    .where("ticket_id", "is not", null)
    .execute();
  const ids = own.flatMap((row) => (row.ticket_id ? [row.ticket_id] : []));
  const done: string[] = [];
  for (const part of chunks(ids))
    done.push(
      ...(
        await subgraph
          .index()
          .selectFrom("tickets")
          .select("id")
          .where("id", "in", part)
          .where("status_category", "in", ["COMPLETED", "CANCELED"])
          .execute()
      ).map((row) => row.id),
    );
  return done;
}

/** `setAutoWatch`: the member's own profile, written through the bot like `setHandle` (D22). */
export async function setAutoWatch(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  args: { workspaceId: string; autoWatch?: boolean | null },
): Promise<boolean | null> {
  const context = subgraph.adminContext(request);
  const { state } = await admin.requireRole(context, args.workspaceId, "GUEST");
  const own = state.members.find(
    (member) => member.address.toLowerCase() === context.caller,
  );
  if (!own) return notFound("member");
  const autoWatch = args.autoWatch ?? null;
  await admin.run(context, args.workspaceId, [
    context.ids.action(
      Workspace.actions.upsertMemberProfile({
        profile: { ...own, autoWatch } as never,
        at: context.now().toISOString(),
      }),
    ),
  ]);
  return autoWatch;
}

/** The notifier's failed jobs for an owner or admin, else null. */
export async function status(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
) {
  const scope = await subgraph.scope(request, workspaceId);
  return notifierStatus(workspaceId, scope.viewer);
}

/** Retry of "Notifications are paused": reprocesses the failed jobs and returns how many got through. */
export async function retry(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
): Promise<number> {
  const scope = await subgraph.scope(request, workspaceId);
  const result = await retryNotifier(workspaceId, scope.viewer);
  if (!result)
    fail("FORBIDDEN", "Only owners and admins can retry the notifier.", {
      requiredRole: "ADMIN",
    });
  return result.retried;
}

type DeadLetters = {
  list(): { meta: { name: string } }[];
  listDeadLetters(
    remoteName: string,
    cursor?: string,
    limit?: number,
  ): Promise<{ results: { documentId: string }[]; nextCursor?: string }>;
};

/**
 * R5: the documents whose sync status is ERROR are those with an operation in
 * a remote's dead letter ("ISyncInspector.listDeadLetters", 03 documents and
 * drives, "Failed operations"); the platform gives no timestamp, so the
 * notifier records when it first saw each. Idempotent: the notifier keeps the
 * last lister.
 */
export function watchSync(subgraph: TicketLandiaSubgraph): void {
  setStuckDocumentLister(async () => {
    const manager = subgraph.syncManager as unknown as DeadLetters | undefined;
    if (!manager?.listDeadLetters) return [];
    const stuck = new Set<string>();
    for (const remote of manager.list()) {
      let cursor: string | undefined;
      for (let page = 0; page < 20; page += 1) {
        const letters = await manager.listDeadLetters(
          remote.meta.name,
          cursor,
          100,
        );
        for (const letter of letters.results) stuck.add(letter.documentId);
        if (!letters.nextCursor || letters.results.length === 0) break;
        cursor = letters.nextCursor;
      }
    }
    return [...stuck].map((documentId) => ({ documentId }));
  });
}

type Mutation<A> = (
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  args: A,
) => Promise<number>;

export const setNotificationsRead: Mutation<{
  workspaceId: string;
  ids: string[];
  read: boolean;
}> = async (subgraph, request, args) => {
  checkIds(args.ids);
  return setRead(
    await viewerOf(subgraph, request, args.workspaceId),
    args.workspaceId,
    args.ids,
    args.read,
  );
};

export const markAllNotificationsRead: Mutation<{
  workspaceId: string;
  filter?: FilterInput | null;
}> = async (subgraph, request, args) =>
  markAllRead(
    await viewerOf(subgraph, request, args.workspaceId),
    args.workspaceId,
    filterOf(args.filter),
  );

export const snoozeNotifications: Mutation<{
  workspaceId: string;
  ids: string[];
  until?: string | Date | null;
}> = async (subgraph, request, args) => {
  checkIds(args.ids);
  const until = args.until ? new Date(args.until) : null;
  if (until && until.getTime() <= notifierNow().getTime())
    invalid("until", "until is in the past.");
  return snooze(
    await viewerOf(subgraph, request, args.workspaceId),
    args.workspaceId,
    args.ids,
    until,
  );
};

export const deleteNotifications: Mutation<{
  workspaceId: string;
  ids: string[];
}> = async (subgraph, request, args) => {
  checkIds(args.ids);
  return deleteByIds(
    await viewerOf(subgraph, request, args.workspaceId),
    args.workspaceId,
    args.ids,
  );
};

export const deleteNotificationsWhere: Mutation<{
  workspaceId: string;
  kind: "READ" | "COMPLETED_TICKETS";
}> = async (subgraph, request, args) => {
  const caller = await viewerOf(subgraph, request, args.workspaceId);
  return deleteWhere(
    caller,
    args.workspaceId,
    args.kind,
    args.kind === "COMPLETED_TICKETS"
      ? await completedTicketsOf(subgraph, args.workspaceId, caller)
      : [],
  );
};

/** Notifications are rows of the owner's notifier: a mutation on another Switchboard answers `NOT_OWNER`. */
function owned(
  subgraph: TicketLandiaSubgraph,
  request: unknown,
  workspaceId: string,
) {
  return requireOwnedWorkspace(subgraph.adminContext(request), workspaceId);
}

export function inboxEntries(
  schema: SchemaBuilder<TicketLandiaSubgraph>,
): SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
  const workspaceId = ph.PHID(required);
  const ids = ph.list(ph.ID(required), required);
  return [
    schema.query("inbox", {
      args: {
        workspaceId,
        filter: ph.ref(InboxFilter),
        first: ph.Int({ required: true, defaultValue: 50 }),
        after: ph.String(),
      },
      type: ph.ref(InboxPage, required),
      resolve: ({ args, request, subgraph }) =>
        inbox(subgraph, request, args) as never,
    }),
    schema.query("inboxItem", {
      args: { workspaceId, id: ph.ID(required) },
      type: ph.ref(InboxItem),
      resolve: ({ args, request, subgraph }) =>
        inboxItem(subgraph, request, args) as never,
    }),
    schema.query("notifierStatus", {
      args: { workspaceId },
      type: ph.ref(NotifierStatus),
      resolve: ({ args, request, subgraph }) =>
        status(subgraph, request, args.workspaceId) as never,
    }),
    schema.query("inboxCount", {
      args: { workspaceId },
      type: ph.ref(InboxCount, required),
      resolve: ({ args, request, subgraph }) =>
        count(subgraph, request, args.workspaceId) as never,
    }),
    schema.subscription("inboxChanged", {
      args: { workspaceId },
      type: ph.ref(InboxCount, required),
      subscribe: ({ args, request, subgraph }) =>
        changed(subgraph, request, args.workspaceId) as never,
    }),
    schema.mutation("setNotificationsRead", {
      args: { workspaceId, ids, read: ph.Boolean(required) },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return setNotificationsRead(subgraph, request, args as never);
      },
    }),
    schema.mutation("markAllNotificationsRead", {
      args: { workspaceId, filter: ph.ref(InboxFilter) },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return markAllNotificationsRead(subgraph, request, args);
      },
    }),
    schema.mutation("snoozeNotifications", {
      args: { workspaceId, ids, until: ph.DateTime() },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return snoozeNotifications(subgraph, request, args as never);
      },
    }),
    schema.mutation("deleteNotifications", {
      args: { workspaceId, ids },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return deleteNotifications(subgraph, request, args as never);
      },
    }),
    schema.mutation("deleteNotificationsWhere", {
      args: { workspaceId, kind: ph.ref(NotificationBulkKind, required) },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return deleteNotificationsWhere(subgraph, request, args);
      },
    }),
    schema.mutation("retryNotifier", {
      args: { workspaceId },
      type: ph.Int(required),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return retry(subgraph, request, args.workspaceId);
      },
    }),
    schema.mutation("setAutoWatch", {
      args: { workspaceId, autoWatch: ph.Boolean() },
      type: ph.Boolean(),
      resolve: async ({ args, request, subgraph }) => {
        await owned(subgraph, request, args.workspaceId);
        return setAutoWatch(subgraph, request, args);
      },
    }),
  ];
}
