// The in-memory DashboardsApi the dashboard tests render against: each widget
// query answers from a field a test sets, and every call is recorded.
import type {
  BreakdownBar,
  BurnupResult,
  DashboardsApi,
  InitiativeProgressRow,
  MeasuredValue,
  PulseColumn,
  RepoConflictCount,
  StatusStretch,
  ThroughputWeek,
  ActivityRow,
} from "../api.js";

export class FakeDashboardsApi implements DashboardsApi {
  calls: { method: keyof DashboardsApi; input: unknown }[] = [];
  count: MeasuredValue = { value: 7, measure: "COUNT" };
  bars: BreakdownBar[] = [];
  weeks: ThroughputWeek[] = [];
  burn: BurnupResult = {
    measure: "COUNT",
    days: [],
    unestimated: 0,
    endDate: null,
    forecast: null,
    noForecast: null,
  };
  pulseColumns: PulseColumn[] = [];
  feed: ActivityRow[] = [];
  history: StatusStretch[] = [];
  conflicts: RepoConflictCount[] = [];
  initiatives: InitiativeProgressRow[] = [];
  failNext: string | null = null;

  private answer<T>(
    method: keyof DashboardsApi,
    input: unknown,
    value: () => T,
  ): Promise<T> {
    this.calls.push({ method, input });
    if (this.failNext) {
      const code = this.failNext;
      this.failNext = null;
      return Promise.reject(Object.assign(new Error(code), { code }));
    }
    return Promise.resolve(value());
  }

  callsOf(method: keyof DashboardsApi) {
    return this.calls.filter((call) => call.method === method);
  }

  ticketCount(
    query: Parameters<DashboardsApi["ticketCount"]>[0],
    measure: "COUNT" | "POINTS",
  ) {
    return this.answer("ticketCount", { query, measure }, () => this.count);
  }
  ticketBreakdown(
    query: Parameters<DashboardsApi["ticketBreakdown"]>[0],
    by: string,
    measure: "COUNT" | "POINTS",
  ) {
    return this.answer(
      "ticketBreakdown",
      { query, by, measure },
      () => this.bars,
    );
  }
  throughput(query: Parameters<DashboardsApi["throughput"]>[0], weeks: number) {
    return this.answer("throughput", { query, weeks }, () => this.weeks);
  }
  burnup(input: Parameters<DashboardsApi["burnup"]>[0]) {
    return this.answer("burnup", input, () => this.burn);
  }
  pulse(
    query: Parameters<DashboardsApi["pulse"]>[0],
    unit: string,
    columns: number,
    who: string,
  ) {
    return this.answer(
      "pulse",
      { query, unit, columns, who },
      () => this.pulseColumns,
    );
  }
  activityFeed(
    query: Parameters<DashboardsApi["activityFeed"]>[0],
    options: Parameters<DashboardsApi["activityFeed"]>[1],
  ) {
    return this.answer("activityFeed", { query, options }, () => ({
      rows: this.feed,
      hasMore: false,
    }));
  }
  statusHistory(workspaceId: string, ticketId: string) {
    return this.answer(
      "statusHistory",
      { workspaceId, ticketId },
      () => this.history,
    );
  }
  githubConflictCounts(workspaceId: string, projectIds: string[] | null) {
    return this.answer(
      "githubConflictCounts",
      { workspaceId, projectIds },
      () => this.conflicts,
    );
  }
  initiativeProgress(
    input: Parameters<DashboardsApi["initiativeProgress"]>[0],
  ) {
    return this.answer("initiativeProgress", input, () => this.initiatives);
  }
}
