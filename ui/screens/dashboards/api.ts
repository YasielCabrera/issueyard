// The typed client of the widget queries (11 "Widget catalog", 18), over the
// bare transport of ui/lib/index-graphql.tsx. Tests put a fake in its place.
import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { useIndexGraphql, type IndexGraphql } from "../../lib/index-graphql.js";
import { DASHBOARD_OPERATIONS } from "./operations.js";

export type Measure = "COUNT" | "POINTS";

/** What every widget query takes (18 `WidgetQuery`). */
export type WidgetQuery = {
  workspaceId: string;
  projectId?: string | null;
  filters?: Record<string, unknown> | null;
  today: string;
  timeZone: string;
};

export type MeasuredValue = { value: number; measure: Measure };
export type BreakdownBar = {
  key: string;
  label: string;
  color: string | null;
  value: number;
};
export type ThroughputWeek = {
  weekStart: string;
  created: number;
  completed: number;
};
export type BurnupSource = {
  kind: "CYCLE" | "ACTIVE_CYCLE" | "INITIATIVE" | "ALL";
  cycleId?: string;
  initiativeId?: string;
};
export type BurnupResult = {
  measure: Measure;
  days: { date: string; scope: number; started: number; completed: number }[];
  unestimated: number;
  endDate: string | null;
  forecast: {
    velocity: number;
    growth: number;
    projected: string;
    optimistic: string;
    pessimistic: string;
  } | null;
  noForecast: "NO_COMPLETIONS" | "NOTHING_LEFT" | null;
};
export type PulseColumn = { start: string; cells: number[] };
export type ActivityRow = {
  id: string;
  ticketId: string;
  ticketKey: string | null;
  ticketTitle: string;
  type: string;
  family: string;
  actor: {
    kind: string;
    address: string | null;
    agentId: string | null;
    label: string | null;
  };
  at: string;
  summary: Record<string, unknown>;
};
export type StatusStretch = {
  statusId: string;
  category: string;
  enteredAt: string;
  leftAt: string | null;
};
export type RepoConflictCount = {
  projectId: string;
  githubRepo: string;
  linked: number;
  conflicts: number;
};
export type InitiativeProgressRow = {
  id: string;
  title: string;
  status: string;
  targetDate: string | null;
  health: "ON_TRACK" | "AT_RISK" | "OFF_TRACK" | null;
  noHealth: string | null;
  elapsed: number | null;
  progress: { total: number; completed: number; canceled: number };
};

export interface DashboardsApi {
  ticketCount(query: WidgetQuery, measure: Measure): Promise<MeasuredValue>;
  ticketBreakdown(
    query: WidgetQuery,
    by: string,
    measure: Measure,
  ): Promise<BreakdownBar[]>;
  throughput(query: WidgetQuery, weeks: number): Promise<ThroughputWeek[]>;
  burnup(input: {
    query: WidgetQuery;
    source: BurnupSource;
    measure: Measure;
    days: number;
    forecastWeeks: number;
  }): Promise<BurnupResult>;
  pulse(
    query: WidgetQuery,
    unit: string,
    columns: number,
    who: string,
  ): Promise<PulseColumn[]>;
  activityFeed(
    query: WidgetQuery,
    options: { actor?: string | null; families?: string[]; first: number },
  ): Promise<{ rows: ActivityRow[]; hasMore: boolean }>;
  statusHistory(
    workspaceId: string,
    ticketId: string,
  ): Promise<StatusStretch[]>;
  githubConflictCounts(
    workspaceId: string,
    projectIds: string[] | null,
  ): Promise<RepoConflictCount[]>;
  initiativeProgress(input: {
    workspaceId: string;
    projectId?: string | null;
    ids: string[] | null;
    status: string[] | null;
    sort: string;
  }): Promise<InitiativeProgressRow[]>;
}

export function dashboardsApi(send: IndexGraphql): DashboardsApi {
  const call = async <T>(
    name: keyof typeof DASHBOARD_OPERATIONS,
    field: string,
    variables: Record<string, unknown>,
  ) =>
    (await send<Record<string, T>>(DASHBOARD_OPERATIONS[name], variables))[
      field
    ];
  return {
    ticketCount: (query, measure) =>
      call("ticketCount", "ticketCount", { query, measure }),
    ticketBreakdown: (query, by, measure) =>
      call("ticketBreakdown", "ticketBreakdown", { query, by, measure }),
    throughput: (query, weeks) =>
      call("throughput", "throughput", { query, weeks }),
    burnup: (input) => call("burnup", "burnup", input),
    pulse: (query, unit, columns, who) =>
      call("pulse", "pulse", { query, unit, columns, who }),
    activityFeed: (query, options) =>
      call("activityFeed", "activityFeed", {
        query,
        actor: options.actor ?? null,
        families: options.families?.length ? options.families : null,
        first: options.first,
      }),
    statusHistory: (workspaceId, ticketId) =>
      call("statusHistory", "statusHistory", { workspaceId, ticketId }),
    githubConflictCounts: (workspaceId, projectIds) =>
      call("githubConflictCounts", "githubConflictCounts", {
        workspaceId,
        projectIds,
      }),
    async initiativeProgress(input) {
      const page = await call<{ rows: InitiativeProgressRow[] }>(
        "initiativeProgress",
        "initiatives",
        {
          workspaceId: input.workspaceId,
          projectId: input.projectId ?? null,
          ids: input.ids?.length ? input.ids : null,
          status: input.status,
          sort: input.sort,
        },
      );
      return page.rows;
    },
  };
}

const DashboardsApiContext = createContext<DashboardsApi | null>(null);

/** Puts `api` in place of the Switchboard's index subgraph, for tests. */
export function DashboardsApiProvider(props: {
  api: DashboardsApi;
  children: ReactNode;
}) {
  return createElement(
    DashboardsApiContext.Provider,
    { value: props.api },
    props.children,
  );
}

/** The widget client, or undefined while Connect has no Switchboard. */
export function useDashboardsApi(): DashboardsApi | undefined {
  const provided = useContext(DashboardsApiContext);
  const send = useIndexGraphql();
  return useMemo(
    () => provided ?? (send ? dashboardsApi(send) : undefined),
    [provided, send],
  );
}
