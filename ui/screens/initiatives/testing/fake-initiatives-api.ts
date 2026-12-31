// An in-memory `InitiativesApi` for component tests: it filters like the
// subgraph does and records every list call.
import type { ActivityRow } from "../../dashboards/api.js";
import type {
  InitiativeDetailData,
  InitiativePage,
  InitiativeRow,
  InitiativeStatus,
  InitiativesApi,
  ListInput,
  Progress,
} from "../api.js";

export const progress = (patch: Partial<Progress> = {}): Progress => ({
  total: 0,
  completed: 0,
  canceled: 0,
  started: 0,
  totalPoints: 0,
  completedPoints: 0,
  canceledPoints: 0,
  startedPoints: 0,
  unestimated: 0,
  ...patch,
});

export function initiativeRow(
  patch: Partial<InitiativeRow> & { id: string },
): InitiativeRow {
  return {
    title: patch.id,
    status: "PLANNED",
    ownerAddress: null,
    priority: "NONE",
    startDate: null,
    targetDate: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    projectIds: [],
    progress: progress(),
    health: null,
    noHealth: "NO_TARGET_DATE",
    elapsed: null,
    ...patch,
  };
}

const STATUSES: InitiativeStatus[] = [
  "PROPOSED",
  "PLANNED",
  "ACTIVE",
  "COMPLETED",
  "CANCELED",
];

type Tuple = [number | string | null, string, string];

const RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  NONE: 4,
};

function sortKey(sort: string | undefined, row: InitiativeRow) {
  switch (sort ?? "PRIORITY") {
    case "TITLE":
      return row.title.toLowerCase();
    case "TARGET":
      return row.targetDate;
    case "PROGRESS": {
      const open = row.progress.total - row.progress.canceled;
      return open > 0 ? row.progress.completed / open : 0;
    }
    default:
      return RANK[row.priority] ?? 4;
  }
}

function compareTuples(a: Tuple, b: Tuple, direction: 1 | -1) {
  const [x, y] = [a[0], b[0]];
  let primary = 0;
  if (x !== y) {
    if (x === null) primary = 1;
    else if (y === null) primary = -1;
    else primary = direction * (x < y ? -1 : 1);
  }
  return primary || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]);
}

/** Like the subgraph, the cursor is the last row's sort tuple plus a hash of the arguments. */
export class FakeInitiativesApi implements InitiativesApi {
  rows: InitiativeRow[] = [];
  byProject: InitiativeDetailData["byProject"] = [];
  feed: ActivityRow[] = [];
  calls: ListInput[] = [];
  private listeners = new Set<() => void>();

  list(input: ListInput): Promise<InitiativePage> {
    this.calls.push(input);
    const scoped = this.rows.filter(
      (row) =>
        (!input.projectId || row.projectIds.includes(input.projectId)) &&
        (!input.ids || input.ids.includes(row.id)),
    );
    const wanted = input.status?.length ? input.status : null;
    const matching = scoped.filter(
      (row) => !wanted || wanted.includes(row.status),
    );
    const first = input.first ?? 50;
    const direction = input.direction === "DESC" ? -1 : 1;
    const tupleOf = (row: InitiativeRow): Tuple => [
      sortKey(input.sort, row),
      row.title,
      row.id,
    ];
    const hash = JSON.stringify([
      input.projectId ?? null,
      input.status ?? null,
      input.ids ?? null,
      input.sort ?? null,
      input.direction ?? null,
    ]);
    let resumed: Tuple | null = null;
    if (input.after) {
      try {
        const cursor = JSON.parse(atob(input.after)) as { h: string; k: Tuple };
        if (cursor.h !== hash || !Array.isArray(cursor.k)) throw new Error();
        resumed = cursor.k;
      } catch {
        return Promise.reject(
          Object.assign(new Error("The cursor isn't valid."), {
            code: "INVALID_INPUT",
          }),
        );
      }
    }
    const ordered = matching
      .map((row) => ({ row, tuple: tupleOf(row) }))
      .sort((a, b) => compareTuples(a.tuple, b.tuple, direction))
      .filter(
        ({ tuple }) => !resumed || compareTuples(tuple, resumed, direction) > 0,
      );
    const page = ordered.slice(0, first);
    return Promise.resolve({
      rows: page.map(({ row }) => row),
      endCursor: page.length
        ? btoa(JSON.stringify({ h: hash, k: page.at(-1)!.tuple }))
        : null,
      hasMore: ordered.length > first,
      statusCounts: STATUSES.map((status) => ({
        status,
        count: scoped.filter((row) => row.status === status).length,
      })),
    });
  }

  detail(_workspaceId: string, id: string) {
    const initiative = this.rows.find((row) => row.id === id);
    return Promise.resolve(
      initiative ? { initiative, byProject: this.byProject } : null,
    );
  }

  activity(_workspaceId: string, _initiativeId: string, first: number) {
    return Promise.resolve(this.feed.slice(0, first));
  }

  watch(_workspaceId: string, onChange: () => void) {
    this.listeners.add(onChange);
    return () => void this.listeners.delete(onChange);
  }

  /** Tells every watcher that an issue or initiative changed. */
  emit() {
    for (const listener of this.listeners) listener();
  }
}
