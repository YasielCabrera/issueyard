const PROGRESS = `progress { total completed canceled started totalPoints completedPoints canceledPoints startedPoints unestimated }`;
const ROW = `id projectId name startDate endDate completedAt state unfinished ${PROGRESS}`;
const SCOPE = `scope started completed canceled addedAfterStart removed carriedOverIn leftUnfinished`;

/** The GraphQL documents of this screen, validated against the contract by tests/ui/index-api.test.ts. */
export const CYCLES_OPERATIONS = {
  cycles: `query Cycles($workspaceId: PHID!, $projectId: PHID!, $group: CycleGroup!, $first: Int!, $after: String) {
  cycles(workspaceId: $workspaceId, projectId: $projectId, group: $group, first: $first, after: $after) {
    rows { ${ROW} } endCursor hasMore totalCount
  }
}`,
  cycle: `query Cycle($workspaceId: PHID!, $projectId: PHID!, $id: OID!) {
  cycle(workspaceId: $workspaceId, projectId: $projectId, id: $id) {
    cycle { ${ROW} } count { ${SCOPE} } points { ${SCOPE} }
  }
}`,
  unfinishedTicketIds: `query UnfinishedTicketIds($workspaceId: PHID!, $projectId: PHID!, $cycleId: OID!) {
  unfinishedTicketIds(workspaceId: $workspaceId, projectId: $projectId, cycleId: $cycleId)
}`,
  ticketKeys: `query TicketKeys($workspaceId: PHID!, $ids: [PHID!]!) {
  ticketsByIds(workspaceId: $workspaceId, ids: $ids) { id key }
}`,
  cycleAssignees: `query CycleAssignees($workspaceId: PHID!, $projectId: PHID!, $cycleId: OID!) {
  cycleAssignees(workspaceId: $workspaceId, projectId: $projectId, cycleId: $cycleId) {
    assignee { address githubLogin } total completed points completedPoints
  }
}`,
  ticketCycles: `query TicketCycles($workspaceId: PHID!, $ticketId: PHID!) {
  ticketCycles(workspaceId: $workspaceId, ticketId: $ticketId) {
    stretches { cycleId enteredAt leftAt } cycleIds carriedOver
  }
}`,
} as const satisfies Record<string, string>;
