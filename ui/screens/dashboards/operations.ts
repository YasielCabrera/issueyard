/** The GraphQL documents of this screen, validated against the contract by tests/ui/index-api.test.ts. */
export const DASHBOARD_OPERATIONS = {
  ticketCount: `query TicketCount($query: WidgetQuery!, $measure: Measure!) { ticketCount(query: $query, measure: $measure) { value measure } }`,
  ticketBreakdown: `query TicketBreakdown($query: WidgetQuery!, $by: BreakdownBy!, $measure: Measure!) { ticketBreakdown(query: $query, by: $by, measure: $measure) { key label color value } }`,
  throughput: `query Throughput($query: WidgetQuery!, $weeks: Int!) { throughput(query: $query, weeks: $weeks) { weekStart created completed } }`,
  burnup: `query Burnup($query: WidgetQuery!, $source: BurnupSource!, $measure: Measure!, $days: Int!, $forecastWeeks: Int!) { burnup(query: $query, source: $source, measure: $measure, days: $days, forecastWeeks: $forecastWeeks) { measure days { date scope started completed } unestimated endDate forecast { velocity growth projected optimistic pessimistic } noForecast } }`,
  pulse: `query Pulse($query: WidgetQuery!, $unit: PulseUnit!, $columns: Int!, $who: PulseWho!) { pulse(query: $query, unit: $unit, columns: $columns, who: $who) { start cells } }`,
  activityFeed: `query ActivityFeed($query: WidgetQuery!, $actor: EthereumAddress, $families: [ActivityFamily!], $first: Int!) { activityFeed(query: $query, actor: $actor, families: $families, first: $first) { rows { id ticketId ticketKey ticketTitle type family actor { kind address agentId label } at summary } endCursor hasMore } }`,
  statusHistory: `query StatusHistory($workspaceId: PHID!, $ticketId: PHID!) { statusHistory(workspaceId: $workspaceId, ticketId: $ticketId) { statusId category enteredAt leftAt } }`,
  githubConflictCounts: `query GitHubConflictCounts($workspaceId: PHID!, $projectIds: [PHID!]) { githubConflictCounts(workspaceId: $workspaceId, projectIds: $projectIds) { projectId githubRepo linked conflicts } }`,
  initiativeProgress: `query InitiativeProgress($workspaceId: PHID!, $projectId: PHID, $ids: [PHID!], $status: [InitiativeStatus!], $sort: InitiativeSort!) { initiatives(workspaceId: $workspaceId, projectId: $projectId, ids: $ids, status: $status, sort: $sort, first: 100) { rows { id title status targetDate health noHealth elapsed progress { total completed canceled } } } }`,
} as const satisfies Record<string, string>;
