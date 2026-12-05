/**
 * `cycles`, `cycle`, `unfinishedTicketIds`, `cycleAssignees` and
 * `ticketCycles` (18, M5; 09). State comes from the server's UTC date, and
 * every count covers only the tickets the caller can read.
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import { ph } from "document-model";
import {
  cycleEndMoment,
  cycleState,
  progressOf,
  type CycleState,
  type Progress,
} from "../../packages/planning/src/index.js";
import { serverToday } from "../../processors/shared/index.js";
import { invalid, limit, notFound } from "./errors.js";
import type { TicketLandiaSubgraph } from "./index.js";
import { readable, type IndexReader, type Scope } from "./reads.js";
import {
  AssigneeProgress,
  CycleDetail,
  CycleGroup,
  CyclePage,
  TicketCycles,
} from "./schema.js";

const UNFINISHED = new Set(["BACKLOG", "UNSTARTED", "STARTED"]);
const UNFINISHED_IDS_MAX = 5_000;

type CycleRecord = {
  id: string;
  project_id: string;
  name: string;
  start_date: string;
  end_date: string;
  completed_at: Date | null;
};

type TicketFacts = {
  id: string;
  cycle_id: string | null;
  status_category: string;
  archived_at: Date | null;
  estimate: number | null;
};

const datesOf = (cycle: CycleRecord) => ({
  startDate: cycle.start_date,
  endDate: cycle.end_date,
  completedAt: cycle.completed_at?.toISOString() ?? null,
});

const stateOf = (cycle: CycleRecord, today: string): CycleState =>
  cycleState(datesOf(cycle), today);

const isUnfinished = (category: string) => UNFINISHED.has(category);

/** Archived unfinished tickets are outside a cycle's total (09 "Cycle detail"). */
const counted = (ticket: TicketFacts) =>
  !(ticket.archived_at && isUnfinished(ticket.status_category));

async function readableProject(db: IndexReader, scope: Scope, id: string) {
  const project = await db
    .selectFrom("projects")
    .select("id")
    .where("id", "=", id)
    .where(readable(scope, "projects", "id"))
    .executeTakeFirst();
  if (!project) return notFound("project");
}

async function cyclesOf(db: IndexReader, scope: Scope, projectId: string) {
  await readableProject(db, scope, projectId);
  return (await db
    .selectFrom("cycles")
    .select([
      "id",
      "project_id",
      "name",
      "start_date",
      "end_date",
      "completed_at",
    ])
    .where("project_id", "=", projectId)
    .execute()) as CycleRecord[];
}

async function ticketsIn(
  db: IndexReader,
  scope: Scope,
  projectId: string,
  cycleIds: readonly string[],
) {
  if (!cycleIds.length) return [];
  return (await db
    .selectFrom("tickets")
    .select(["id", "cycle_id", "status_category", "archived_at", "estimate"])
    .where("project_id", "=", projectId)
    .where("cycle_id", "in", [...cycleIds])
    .where(readable(scope, "tickets", "id"))
    .execute()) as TicketFacts[];
}

function rowOf(
  cycle: CycleRecord,
  tickets: readonly TicketFacts[],
  today: string,
) {
  return {
    id: cycle.id,
    projectId: cycle.project_id,
    name: cycle.name,
    startDate: cycle.start_date,
    endDate: cycle.end_date,
    completedAt: cycle.completed_at,
    state: stateOf(cycle, today),
    progress: progressOf(tickets),
    unfinished: tickets.filter(
      (ticket) => isUnfinished(ticket.status_category) && !ticket.archived_at,
    ).length,
  };
}

function decodeCycleCursor(after: string, hash: string): string {
  let cursor: { h?: unknown; k?: unknown } | null;
  try {
    cursor = JSON.parse(
      Buffer.from(after, "base64url").toString(),
    ) as typeof cursor;
  } catch {
    return invalid("after", "The cursor isn't valid.");
  }
  if (!cursor || cursor.h !== hash || typeof cursor.k !== "string")
    return invalid("after", "The cursor comes from other arguments.");
  return cursor.k;
}

export async function cycles(
  db: IndexReader,
  scope: Scope,
  args: {
    projectId: string;
    group: "PLANNED" | "COMPLETED";
    first: number;
    after?: string | null;
  },
  today: string,
) {
  limit("first", args.first, 100);
  const inGroup = (await cyclesOf(db, scope, args.projectId)).filter(
    (cycle) =>
      (stateOf(cycle, today) === "COMPLETED") === (args.group === "COMPLETED"),
  );
  const direction = args.group === "COMPLETED" ? -1 : 1;
  const keyOf = (cycle: CycleRecord) => `${cycle.start_date}|${cycle.id}`;
  inGroup.sort((a, b) => direction * keyOf(a).localeCompare(keyOf(b)));
  const hash = createHash("sha256")
    .update(JSON.stringify([args.projectId, args.group]))
    .digest("base64url")
    .slice(0, 16);
  const after = args.after ? decodeCycleCursor(args.after, hash) : null;
  const rest =
    after === null
      ? inGroup
      : inGroup.filter(
          (cycle) => direction * keyOf(cycle).localeCompare(after) > 0,
        );
  const page = rest.slice(0, args.first);
  const tickets = await ticketsIn(
    db,
    scope,
    args.projectId,
    page.map((cycle) => cycle.id),
  );
  return {
    rows: page.map((cycle) =>
      rowOf(
        cycle,
        tickets.filter((ticket) => ticket.cycle_id === cycle.id),
        today,
      ),
    ),
    endCursor: page.at(-1)
      ? Buffer.from(
          JSON.stringify({ h: hash, k: keyOf(page.at(-1)!) }),
        ).toString("base64url")
      : null,
    hasMore: rest.length > page.length,
    totalCount: inGroup.length,
  };
}

type Stretch = {
  ticket_id: string;
  cycle_id: string;
  entered_at: Date;
  left_at: Date | null;
};
type History = {
  ticket_id: string;
  category: string;
  entered_at: Date;
  left_at: Date | null;
};

function categoryAt(history: readonly History[], ticketId: string, ms: number) {
  return history.find(
    (row) =>
      row.ticket_id === ticketId &&
      row.entered_at.getTime() <= ms &&
      (row.left_at === null || row.left_at.getTime() > ms),
  )?.category;
}

/** 09 "Carry-over history": the scope numbers of one cycle, in tickets or in points. */
function scopeNumbers(
  cycle: CycleRecord,
  state: CycleState,
  progress: Progress,
  tickets: ReadonlyMap<string, TicketFacts>,
  stretches: readonly Stretch[],
  history: readonly History[],
  cycleById: ReadonlyMap<string, CycleRecord>,
  weigh: (ticket: TicketFacts) => number,
  pointsMode: boolean,
) {
  const endMs = cycleEndMoment(datesOf(cycle)).getTime();
  const inThisCycle = stretches.filter((s) => s.cycle_id === cycle.id);
  const sum = (ids: Iterable<string>) =>
    [...new Set(ids)].reduce((total, id) => total + weigh(tickets.get(id)!), 0);
  const unfinishedAt = (ticketId: string, ms: number) => {
    const category = categoryAt(history, ticketId, ms);
    return category !== undefined && isUnfinished(category);
  };
  const addedAfterStart = inThisCycle.filter(
    (s) => s.entered_at.toISOString().slice(0, 10) > cycle.start_date,
  );
  const removed = inThisCycle.filter(
    (s) =>
      s.left_at !== null &&
      s.left_at.getTime() < endMs &&
      unfinishedAt(s.ticket_id, s.left_at.getTime()),
  );
  const reachedEnd = inThisCycle.filter(
    (s) =>
      s.entered_at.getTime() < endMs &&
      (s.left_at === null || s.left_at.getTime() >= endMs),
  );
  const leftUnfinished = reachedEnd.filter((s) => {
    const ticket = tickets.get(s.ticket_id)!;
    const archived = ticket.archived_at?.getTime();
    return (
      !(archived !== undefined && archived <= endMs) &&
      unfinishedAt(s.ticket_id, endMs)
    );
  });
  const carriedOverIn = inThisCycle.filter((s) => {
    const previous = stretches
      .filter(
        (other) =>
          other.ticket_id === s.ticket_id &&
          other.cycle_id !== cycle.id &&
          other.entered_at.getTime() < s.entered_at.getTime(),
      )
      .sort((a, b) => b.entered_at.getTime() - a.entered_at.getTime())[0];
    const earlier = previous && cycleById.get(previous.cycle_id);
    if (!previous || !earlier || earlier.start_date >= cycle.start_date)
      return false;
    const earlierEnd = cycleEndMoment(datesOf(earlier)).getTime();
    return (
      (previous.left_at === null || previous.left_at.getTime() >= earlierEnd) &&
      unfinishedAt(s.ticket_id, earlierEnd)
    );
  });
  const pick = (count: number, points: number) => (pointsMode ? points : count);
  return {
    scope: pick(
      progress.total - progress.canceled,
      progress.totalPoints - progress.canceledPoints,
    ),
    started: pick(progress.started, progress.startedPoints),
    completed: pick(progress.completed, progress.completedPoints),
    canceled: pick(progress.canceled, progress.canceledPoints),
    addedAfterStart: sum(addedAfterStart.map((s) => s.ticket_id)),
    removed: sum(removed.map((s) => s.ticket_id)),
    carriedOverIn: sum(carriedOverIn.map((s) => s.ticket_id)),
    leftUnfinished:
      state === "COMPLETED"
        ? sum(leftUnfinished.map((s) => s.ticket_id))
        : null,
  };
}

export async function cycle(
  db: IndexReader,
  scope: Scope,
  args: { projectId: string; id: string },
  today: string,
) {
  const all = await cyclesOf(db, scope, args.projectId);
  const found = all.find((c) => c.id === args.id);
  if (!found) return null;
  const inCycle = await ticketsIn(db, scope, args.projectId, [found.id]);
  const progress = progressOf(inCycle);
  const stretchTickets = await db
    .selectFrom("ticket_cycles")
    .select("ticket_id")
    .where("cycle_id", "=", found.id)
    .execute();
  const ids = [...new Set(stretchTickets.map((row) => row.ticket_id))];
  const facts = ids.length
    ? ((await db
        .selectFrom("tickets")
        .select([
          "id",
          "cycle_id",
          "status_category",
          "archived_at",
          "estimate",
        ])
        .where("id", "in", ids)
        .where(readable(scope, "tickets", "id"))
        .execute()) as TicketFacts[])
    : [];
  const readableIds = facts.map((ticket) => ticket.id);
  const stretches = readableIds.length
    ? ((await db
        .selectFrom("ticket_cycles")
        .select(["ticket_id", "cycle_id", "entered_at", "left_at"])
        .where("ticket_id", "in", readableIds)
        .execute()) as Stretch[])
    : [];
  const history = readableIds.length
    ? ((await db
        .selectFrom("status_history")
        .select(["ticket_id", "category", "entered_at", "left_at"])
        .where("ticket_id", "in", readableIds)
        .execute()) as History[])
    : [];
  const state = stateOf(found, today);
  const byId = new Map(facts.map((ticket) => [ticket.id, ticket]));
  const cycleById = new Map(all.map((c) => [c.id, c]));
  const numbers = (pointsMode: boolean) =>
    scopeNumbers(
      found,
      state,
      progress,
      byId,
      stretches,
      history,
      cycleById,
      pointsMode ? (ticket) => ticket.estimate ?? 0 : () => 1,
      pointsMode,
    );
  return {
    cycle: rowOf(found, inCycle, today),
    count: numbers(false),
    points: numbers(true),
  };
}

export async function unfinishedTicketIds(
  db: IndexReader,
  scope: Scope,
  args: { projectId: string; cycleId: string },
) {
  await readableProject(db, scope, args.projectId);
  const rows = await db
    .selectFrom("tickets")
    .select("id")
    .where("project_id", "=", args.projectId)
    .where("cycle_id", "=", args.cycleId)
    .where("status_category", "in", [...UNFINISHED])
    .where("archived_at", "is", null)
    .where(readable(scope, "tickets", "id"))
    .orderBy("id")
    .limit(UNFINISHED_IDS_MAX)
    .execute();
  return rows.map((row) => row.id);
}

export async function cycleAssignees(
  db: IndexReader,
  scope: Scope,
  args: { projectId: string; cycleId: string },
) {
  await readableProject(db, scope, args.projectId);
  const tickets = (
    await ticketsIn(db, scope, args.projectId, [args.cycleId])
  ).filter(counted);
  const assignees = tickets.length
    ? await db
        .selectFrom("ticket_assignees")
        .select(["ticket_id", "address", "github_login"])
        .where(
          "ticket_id",
          "in",
          tickets.map((ticket) => ticket.id),
        )
        .execute()
    : [];
  const rows = new Map<
    string,
    {
      assignee: { address: string | null; githubLogin: string | null } | null;
      total: number;
      completed: number;
      points: number;
      completedPoints: number;
    }
  >();
  const add = (
    key: string,
    assignee: { address: string | null; githubLogin: string | null } | null,
    ticket: TicketFacts,
  ) => {
    const row = rows.get(key) ?? {
      assignee,
      total: 0,
      completed: 0,
      points: 0,
      completedPoints: 0,
    };
    const points = ticket.estimate ?? 0;
    row.total += 1;
    row.points += points;
    if (ticket.status_category === "COMPLETED") {
      row.completed += 1;
      row.completedPoints += points;
    }
    rows.set(key, row);
  };
  for (const ticket of tickets) {
    const own = assignees.filter((row) => row.ticket_id === ticket.id);
    if (!own.length) add("", null, ticket);
    for (const row of own)
      add(
        row.address ?? `gh:${row.github_login}`,
        {
          address: row.address,
          githubLogin: row.github_login,
        },
        ticket,
      );
  }
  return [...rows.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([, row]) => row);
}

export async function ticketCycles(
  db: IndexReader,
  scope: Scope,
  args: { ticketId: string },
) {
  const ticket = await db
    .selectFrom("tickets")
    .select("id")
    .where("id", "=", args.ticketId)
    .where(readable(scope, "tickets", "id"))
    .executeTakeFirst();
  if (!ticket) return notFound("ticket");
  const stretches = await db
    .selectFrom("ticket_cycles")
    .select(["cycle_id", "entered_at", "left_at"])
    .where("ticket_id", "=", args.ticketId)
    .orderBy("entered_at")
    .execute();
  const stretchCycles = [...new Set(stretches.map((s) => s.cycle_id))];
  const known = new Map(
    (stretchCycles.length
      ? await db
          .selectFrom("cycles")
          .select([
            "id",
            "project_id",
            "name",
            "start_date",
            "end_date",
            "completed_at",
          ])
          .where("id", "in", stretchCycles)
          .execute()
      : []
    ).map((c) => [c.id, c]),
  );
  const cycleIds: string[] = [];
  for (const stretch of stretches) {
    const cycle = known.get(stretch.cycle_id);
    if (!cycle || cycleIds.includes(cycle.id)) continue;
    const end = cycleEndMoment(datesOf(cycle)).getTime();
    if (stretch.left_at === null || stretch.left_at.getTime() >= end)
      cycleIds.push(cycle.id);
  }
  return {
    stretches: stretches.map((s) => ({
      cycleId: s.cycle_id,
      enteredAt: s.entered_at,
      leftAt: s.left_at,
    })),
    cycleIds,
    carriedOver: Math.max(0, cycleIds.length - 1),
  };
}

const required = { required: true } as const;

export function cycleEntries(
  schema: SchemaBuilder<TicketLandiaSubgraph>,
): SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
  const workspaceId = ph.PHID(required);
  const projectId = ph.PHID(required);
  return [
    schema.query("cycles", {
      args: {
        workspaceId,
        projectId,
        group: ph.ref(CycleGroup, required),
        first: ph.Int({ required: true, defaultValue: 20 }),
        after: ph.String(),
      },
      type: ph.ref(CyclePage, required),
      resolve: async ({ args, request, subgraph }) =>
        cycles(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
          serverToday(),
        ) as never,
    }),
    schema.query("cycle", {
      args: { workspaceId, projectId, id: ph.OID(required) },
      type: ph.ref(CycleDetail),
      resolve: async ({ args, request, subgraph }) =>
        cycle(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
          serverToday(),
        ) as never,
    }),
    schema.query("unfinishedTicketIds", {
      args: { workspaceId, projectId, cycleId: ph.OID(required) },
      type: ph.list(ph.PHID(required), required),
      resolve: async ({ args, request, subgraph }) =>
        unfinishedTicketIds(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ),
    }),
    schema.query("cycleAssignees", {
      args: { workspaceId, projectId, cycleId: ph.OID(required) },
      type: ph.list(ph.ref(AssigneeProgress, required), required),
      resolve: async ({ args, request, subgraph }) =>
        cycleAssignees(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ) as never,
    }),
    schema.query("ticketCycles", {
      args: { workspaceId, ticketId: ph.PHID(required) },
      type: ph.ref(TicketCycles, required),
      resolve: async ({ args, request, subgraph }) =>
        ticketCycles(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ) as never,
    }),
  ];
}
