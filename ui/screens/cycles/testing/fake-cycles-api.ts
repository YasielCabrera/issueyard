// A cycle client over a project document and a ticket list, for component
// tests. Like the real index it lags: cycle rows show the document as of the
// last `settle()`, which then announces itself on the change feed. A test
// calls `documentChanged()` after a dispatch, as the processor would.
import { cycleState, utcDay } from "../../../../packages/planning/src/index.js";
import type { ChangeBatch } from "../../../lib/index-api.js";
import type {
  AssigneeProgress,
  CycleDetail,
  CyclePage,
  CycleRow,
  CyclesApi,
  Progress,
  TicketCycles,
} from "../api.js";

export type FakeCycleTicket = {
  id: string;
  key?: string;
  cycleId: string | null;
  category: "BACKLOG" | "UNSTARTED" | "STARTED" | "COMPLETED" | "CANCELED";
  archived?: boolean;
  estimate?: number | null;
};

type CycleDoc = {
  id: string;
  name: string;
  startDate?: string | null;
  endDate?: string | null;
  completedAt?: string | null;
};

const UNFINISHED = ["BACKLOG", "UNSTARTED", "STARTED"];

export class FakeCyclesApi implements CyclesApi {
  calls: string[] = [];
  history = new Map<string, TicketCycles>();
  assignees: AssigneeProgress[] = [];
  failWith: Error | null = null;
  /** Where `settle()` announces a change; a test wires it to its FakeIndexApi. */
  feed: ((batch: ChangeBatch) => void) | null = null;
  private indexed: CycleDoc[];
  private cursor = 0;

  constructor(
    private readonly source: () => {
      projectId: string;
      cycles: readonly CycleDoc[];
    },
    public tickets: FakeCycleTicket[],
    private readonly today: () => string = () => utcDay(new Date()),
  ) {
    this.indexed = this.snapshot();
  }

  private snapshot(): CycleDoc[] {
    return JSON.parse(JSON.stringify(this.source().cycles)) as CycleDoc[];
  }

  /** The index catches up with the document and says so. */
  settle() {
    this.indexed = this.snapshot();
    this.feed?.({
      cursor: String(++this.cursor),
      changes: [{ kind: "CYCLE", id: "any" }],
      reset: false,
    });
  }

  /** The document changed; the index follows a moment later. */
  documentChanged(delayMs = 60) {
    setTimeout(() => this.settle(), delayMs);
  }

  private progress(cycleId: string): Progress {
    const mine = this.tickets.filter(
      (t) =>
        t.cycleId === cycleId &&
        !(t.archived && UNFINISHED.includes(t.category)),
    );
    const count = (...categories: string[]) =>
      mine.filter((t) => categories.includes(t.category)).length;
    return {
      total: mine.length,
      completed: count("COMPLETED"),
      canceled: count("CANCELED"),
      started: count("STARTED", "COMPLETED"),
      totalPoints: 0,
      completedPoints: 0,
      canceledPoints: 0,
      startedPoints: 0,
      unestimated: mine.length,
    };
  }

  private row(cycle: CycleDoc): CycleRow {
    const { projectId } = this.source();
    return {
      id: cycle.id,
      projectId,
      name: cycle.name,
      startDate: cycle.startDate ?? "",
      endDate: cycle.endDate ?? "",
      completedAt: cycle.completedAt ?? null,
      state: cycleState(
        {
          startDate: cycle.startDate ?? "",
          endDate: cycle.endDate ?? "",
          completedAt: cycle.completedAt,
        },
        this.today(),
      ),
      progress: this.progress(cycle.id),
      unfinished: this.tickets.filter(
        (t) =>
          t.cycleId === cycle.id &&
          UNFINISHED.includes(t.category) &&
          !t.archived,
      ).length,
    };
  }

  async cycles(
    _projectId: string,
    group: "PLANNED" | "COMPLETED",
  ): Promise<CyclePage> {
    this.calls.push(`cycles:${group}`);
    if (this.failWith) throw this.failWith;
    const rows = this.indexed
      .map((c) => this.row(c))
      .filter((r) => (r.state === "COMPLETED") === (group === "COMPLETED"))
      .sort((a, b) =>
        group === "COMPLETED"
          ? b.startDate.localeCompare(a.startDate)
          : a.startDate.localeCompare(b.startDate),
      );
    return {
      rows,
      endCursor: null,
      hasMore: false,
      totalCount: rows.length,
    };
  }

  async cycle(_projectId: string, id: string): Promise<CycleDetail | null> {
    this.calls.push(`cycle:${id}`);
    const found = this.indexed.find((c) => c.id === id);
    if (!found) return null;
    const row = this.row(found);
    const numbers = (value: number) => ({
      scope: row.progress.total - row.progress.canceled || value,
      started: row.progress.started,
      completed: row.progress.completed,
      canceled: row.progress.canceled,
      addedAfterStart: 0,
      removed: 0,
      carriedOverIn: 0,
      leftUnfinished: row.state === "COMPLETED" ? row.unfinished : null,
    });
    return { cycle: row, count: numbers(0), points: numbers(0) };
  }

  async unfinishedTicketIds(_projectId: string, cycleId: string) {
    this.calls.push(`unfinished:${cycleId}`);
    return this.tickets
      .filter(
        (t) =>
          t.cycleId === cycleId &&
          UNFINISHED.includes(t.category) &&
          !t.archived,
      )
      .map((t) => t.id);
  }

  async ticketKeys(ids: readonly string[]) {
    return Object.fromEntries(
      this.tickets.flatMap((t) =>
        t.key && ids.includes(t.id) ? [[t.id, t.key]] : [],
      ),
    );
  }

  async cycleAssignees() {
    return this.assignees;
  }

  async ticketCycles(ticketId: string) {
    return (
      this.history.get(ticketId) ?? {
        stretches: [],
        cycleIds: [],
        carriedOver: 0,
      }
    );
  }
}
