/** `initiatives` and `initiative` (18, M5; 09 "Progress and health"). */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import { ph } from "document-model";
import {
  addToProgress,
  emptyProgress,
  initiativeHealth,
  type Progress,
} from "../../packages/planning/src/index.js";
import { systemClock, type Clock } from "../../processors/shared/index.js";
import { invalid, limit, notFound } from "./errors.js";
import type { TicketLandiaSubgraph } from "./index.js";
import { readable, type IndexReader, type Scope } from "./reads.js";
import { OrderDirection } from "./schema.js";
import {
  InitiativeDetail,
  InitiativePage,
  InitiativeSort,
  InitiativeStatus,
} from "./schema.js";

const required = { required: true } as const;

const STATUSES = [
  "PROPOSED",
  "PLANNED",
  "ACTIVE",
  "COMPLETED",
  "CANCELED",
] as const;
const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  NONE: 4,
};
const HEALTH_RANK = { ON_TRACK: 0, AT_RISK: 1, OFF_TRACK: 2 } as const;
const PAGE_MAX = 100;

type Counts = Progress;

type TicketFacts = {
  initiative_id: string | null;
  project_id: string;
  status_category: string;
  estimate: number | null;
  archived_at: Date | string | null;
};

const share = (counts: Counts) => {
  const open = counts.total - counts.canceled;
  return open > 0 ? counts.completed / open : 0;
};

type Row = {
  id: string;
  title: string;
  status: string;
  owner: string | null;
  priority: string;
  start_date: string | null;
  target_date: string | null;
  created_at: Date | string;
};

const iso = (value: Date | string) => new Date(value).toISOString();

async function ticketFacts(
  db: IndexReader,
  scope: Scope,
  initiativeIds: string[],
): Promise<TicketFacts[]> {
  if (initiativeIds.length === 0) return [];
  return db
    .selectFrom("tickets")
    .select([
      "initiative_id",
      "project_id",
      "status_category",
      "estimate",
      "archived_at",
    ])
    .where("initiative_id", "in", initiativeIds)
    .where(readable(scope, "tickets", "id"))
    .execute();
}

async function readableProjects(
  db: IndexReader,
  scope: Scope,
  initiativeIds: string[],
) {
  const links = initiativeIds.length
    ? await db
        .selectFrom("initiative_projects")
        .innerJoin("projects", "projects.id", "initiative_projects.project_id")
        .select([
          "initiative_projects.initiative_id as initiative_id",
          "initiative_projects.project_id as project_id",
          "projects.name as name",
        ])
        .where("initiative_projects.initiative_id", "in", initiativeIds)
        .where(readable(scope, "projects", "id"))
        .orderBy("projects.name")
        .execute()
    : [];
  const byInitiative = new Map<string, { id: string; name: string }[]>();
  for (const link of links) {
    const list = byInitiative.get(link.initiative_id) ?? [];
    list.push({ id: link.project_id, name: link.name });
    byInitiative.set(link.initiative_id, list);
  }
  return byInitiative;
}

function toRow(row: Row, counts: Counts, projectIds: string[], now: string) {
  const health = initiativeHealth({
    status: row.status as (typeof STATUSES)[number],
    total: counts.total,
    completed: counts.completed,
    canceled: counts.canceled,
    startDate: row.start_date,
    targetDate: row.target_date,
    createdAt: iso(row.created_at),
    now,
  });
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    ownerAddress: row.owner,
    priority: row.priority,
    startDate: row.start_date,
    targetDate: row.target_date,
    createdAt: iso(row.created_at),
    projectIds,
    progress: counts,
    health: health.health,
    noHealth: health.noHealth,
    elapsed: health.elapsed,
  };
}

type InitiativeRowResult = ReturnType<typeof toRow>;

const textCompare = (a: string, b: string) => a.localeCompare(b, "en");

function sortKey(
  sort: string,
  row: InitiativeRowResult,
  ownerName: Map<string, string>,
): number | string | null {
  switch (sort) {
    case "PRIORITY":
      return PRIORITY_RANK[row.priority] ?? PRIORITY_RANK.NONE;
    case "TARGET":
      return row.targetDate;
    case "PROGRESS":
      return share(row.progress);
    case "HEALTH":
      return row.health === null ? null : HEALTH_RANK[row.health];
    case "TITLE":
      return row.title.toLowerCase();
    default:
      return row.ownerAddress === null
        ? null
        : (ownerName.get(row.ownerAddress) ?? row.ownerAddress).toLowerCase();
  }
}

function compareKeys(a: number | string | null, b: number | string | null) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : textCompare(String(a), String(b));
}

type SortTuple = [number | string | null, string | null, string, string];

const argsHash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value))
    .digest("base64url")
    .slice(0, 16);

const encodeCursor = (hash: string, tuple: SortTuple) =>
  Buffer.from(JSON.stringify({ h: hash, k: tuple })).toString("base64url");

/** The sort tuple of the last row served, or INVALID_INPUT for a cursor that isn't ours. */
function decodeCursor(after: string, hash: string): SortTuple {
  let cursor: { h?: unknown; k?: unknown } | null;
  try {
    cursor = JSON.parse(
      Buffer.from(after, "base64url").toString(),
    ) as typeof cursor;
  } catch {
    return invalid("after", "The cursor isn't valid.");
  }
  const tuple = cursor?.k;
  if (
    !cursor ||
    cursor.h !== hash ||
    !Array.isArray(tuple) ||
    tuple.length !== 4 ||
    typeof tuple[2] !== "string" ||
    typeof tuple[3] !== "string"
  )
    return invalid("after", "The cursor comes from other arguments.");
  return tuple as SortTuple;
}

type ListArgs = {
  projectId?: string | null;
  status?: readonly string[] | null;
  ids?: readonly string[] | null;
  sort: string;
  direction: string;
  first: number;
  after?: string | null;
};

async function rowsOf(db: IndexReader, scope: Scope, now: string, rows: Row[]) {
  const ids = rows.map((row) => row.id);
  const [facts, projects] = await Promise.all([
    ticketFacts(db, scope, ids),
    readableProjects(db, scope, ids),
  ]);
  const counts = new Map(ids.map((id) => [id, emptyProgress()]));
  for (const ticket of facts)
    addToProgress(counts.get(ticket.initiative_id!)!, ticket);
  return rows.map((row) =>
    toRow(
      row,
      counts.get(row.id)!,
      (projects.get(row.id) ?? []).map((project) => project.id),
      now,
    ),
  );
}

async function visibleInitiatives(
  db: IndexReader,
  scope: Scope,
  args: Pick<ListArgs, "projectId" | "ids">,
): Promise<Row[]> {
  let query = db
    .selectFrom("initiatives")
    .select([
      "id",
      "title",
      "status",
      "owner",
      "priority",
      "start_date",
      "target_date",
      "created_at",
    ])
    .where("workspace_id", "=", scope.workspaceId)
    .where(readable(scope, "initiatives", "id"));
  if (args.ids) query = query.where("id", "in", [...args.ids]);
  if (args.projectId) {
    const linked = db
      .selectFrom("initiative_projects")
      .innerJoin("projects", "projects.id", "initiative_projects.project_id")
      .select("initiative_projects.initiative_id")
      .where("initiative_projects.project_id", "=", args.projectId)
      .where(readable(scope, "projects", "id"));
    query = query.where("id", "in", linked);
  }
  return query.execute();
}

export async function initiatives(
  db: IndexReader,
  scope: Scope,
  args: ListArgs,
  clock: Pick<Clock, "now"> = systemClock,
) {
  limit("first", args.first, PAGE_MAX);
  if (args.first < 1) invalid("first", "first must be at least 1.");
  if (args.ids) limit("ids", args.ids.length, 500);
  const visible = await visibleInitiatives(db, scope, args);
  const statusCounts = STATUSES.map((status) => ({
    status,
    count: visible.filter((row) => row.status === status).length,
  }));
  const wanted = args.status?.length ? new Set(args.status) : null;
  const matching = visible.filter((row) => !wanted || wanted.has(row.status));
  const computed = await rowsOf(db, scope, clock.now().toISOString(), matching);
  const owners = await db
    .selectFrom("members")
    .select(["address", "display_name", "handle"])
    .where("workspace_id", "=", scope.workspaceId)
    .execute();
  const ownerName = new Map(
    owners.map((owner) => [owner.address, owner.display_name ?? owner.handle]),
  );
  const direction = args.direction === "DESC" ? -1 : 1;
  const keyed = computed.map((row) => ({
    row,
    tuple: [
      sortKey(args.sort, row, ownerName),
      row.targetDate,
      row.title,
      row.id,
    ] as SortTuple,
  }));
  const compare = (a: SortTuple, b: SortTuple) => {
    const primary =
      a[0] === null || b[0] === null
        ? compareKeys(a[0], b[0])
        : direction * compareKeys(a[0], b[0]);
    return (
      primary ||
      compareKeys(a[1], b[1]) ||
      textCompare(String(a[2]), String(b[2])) ||
      textCompare(String(a[3]), String(b[3]))
    );
  };
  keyed.sort((a, b) => compare(a.tuple, b.tuple));
  const hash = argsHash({
    workspaceId: scope.workspaceId,
    projectId: args.projectId ?? null,
    status: args.status ?? null,
    ids: args.ids ?? null,
    sort: args.sort,
    direction: args.direction,
  });
  const resumed = args.after ? decodeCursor(args.after, hash) : null;
  const remaining = resumed
    ? keyed.filter(({ tuple }) => compare(tuple, resumed) > 0)
    : keyed;
  const page = remaining.slice(0, args.first);
  const last = page.at(-1);
  return {
    rows: page.map(({ row }) => row),
    endCursor: last ? encodeCursor(hash, last.tuple) : null,
    hasMore: remaining.length > args.first,
    statusCounts,
  };
}

export async function initiative(
  db: IndexReader,
  scope: Scope,
  args: { id: string },
  clock: Pick<Clock, "now"> = systemClock,
) {
  const visible = await visibleInitiatives(db, scope, { ids: [args.id] });
  if (visible.length === 0) return notFound("initiative");
  const [row] = await rowsOf(db, scope, clock.now().toISOString(), visible);
  const projects = (await readableProjects(db, scope, [args.id])).get(args.id);
  const facts = await ticketFacts(db, scope, [args.id]);
  const byProject = (projects ?? []).map((project) => {
    const counts = emptyProgress();
    for (const ticket of facts) {
      if (ticket.project_id === project.id) addToProgress(counts, ticket);
    }
    return { projectId: project.id, progress: counts };
  });
  return { initiative: row, byProject };
}

export function initiativeEntries(
  schema: SchemaBuilder<TicketLandiaSubgraph>,
): SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
  const workspaceId = ph.PHID(required);
  return [
    schema.query("initiatives", {
      args: {
        workspaceId,
        projectId: ph.PHID(),
        status: ph.list(ph.ref(InitiativeStatus, required)),
        ids: ph.list(ph.PHID(required)),
        sort: ph.ref(InitiativeSort, {
          required: true,
          defaultValue: "PRIORITY",
        }),
        direction: ph.ref(OrderDirection, {
          required: true,
          defaultValue: "ASC",
        }),
        first: ph.Int({ required: true, defaultValue: 50 }),
        after: ph.String(),
      },
      type: ph.ref(InitiativePage, required),
      resolve: async ({ args, request, subgraph }) =>
        initiatives(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ) as never,
    }),
    schema.query("initiative", {
      args: { workspaceId, id: ph.PHID(required) },
      type: ph.ref(InitiativeDetail),
      resolve: async ({ args, request, subgraph }) =>
        initiative(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ) as never,
    }),
  ];
}
