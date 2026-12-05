/** The GraphQL documents of this screen, validated against the contract by tests/ui/index-api.test.ts. */

const PROGRESS = `progress { total completed canceled started totalPoints completedPoints canceledPoints startedPoints unestimated }`;

const ROW = `id title status ownerAddress priority startDate targetDate createdAt projectIds ${PROGRESS} health noHealth elapsed`;

export const INITIATIVES_OPERATIONS = {
  initiatives: `query Initiatives($workspaceId: PHID!, $projectId: PHID, $status: [InitiativeStatus!], $ids: [PHID!], $sort: InitiativeSort! = PRIORITY, $direction: OrderDirection! = ASC, $first: Int! = 50, $after: String) { initiatives(workspaceId: $workspaceId, projectId: $projectId, status: $status, ids: $ids, sort: $sort, direction: $direction, first: $first, after: $after) { rows { ${ROW} } endCursor hasMore statusCounts { status count } } }`,
  initiative: `query Initiative($workspaceId: PHID!, $id: PHID!) { initiative(workspaceId: $workspaceId, id: $id) { initiative { ${ROW} } byProject { projectId ${PROGRESS} } } }`,
  initiativeActivity: `query InitiativeActivity($query: WidgetQuery!, $first: Int! = 20) { activityFeed(query: $query, families: [STATUS, COMMENT], first: $first) { rows { id ticketId ticketKey ticketTitle type family actor { kind address agentId label } at summary } } }`,
} as const satisfies Record<string, string>;
