/** The GraphQL documents of this screen, validated against the contract by tests/ui/index-api.test.ts. */
const ITEM = `id type createdAt readAt snoozedUntil projectId projectKey ticketId ticketKey ticketTitle ticketStatusId ticketArchived planId planNumber commentId actor { kind address agentId label } payload excerpt`;

export const INBOX_OPERATIONS = {
  inbox: `query Inbox($workspaceId: PHID!, $filter: InboxFilter, $first: Int!, $after: String) { inbox(workspaceId: $workspaceId, filter: $filter, first: $first, after: $after) { rows { ${ITEM} } endCursor hasMore } }`,
  inboxItem: `query InboxItem($workspaceId: PHID!, $id: ID!) { inboxItem(workspaceId: $workspaceId, id: $id) { ${ITEM} } }`,
  notifierStatus: `query NotifierStatus($workspaceId: PHID!) { notifierStatus(workspaceId: $workspaceId) { paused count error at } }`,
  retryNotifier: `mutation RetryNotifier($workspaceId: PHID!) { retryNotifier(workspaceId: $workspaceId) }`,
  inboxCount: `query InboxCount($workspaceId: PHID!) { inboxCount(workspaceId: $workspaceId) { unread newestCreatedAt } }`,
  inboxChanged: `subscription InboxChanged($workspaceId: PHID!) { inboxChanged(workspaceId: $workspaceId) { unread newestCreatedAt } }`,
  setNotificationsRead: `mutation SetNotificationsRead($workspaceId: PHID!, $ids: [ID!]!, $read: Boolean!) { setNotificationsRead(workspaceId: $workspaceId, ids: $ids, read: $read) }`,
  markAllNotificationsRead: `mutation MarkAllNotificationsRead($workspaceId: PHID!, $filter: InboxFilter) { markAllNotificationsRead(workspaceId: $workspaceId, filter: $filter) }`,
  snoozeNotifications: `mutation SnoozeNotifications($workspaceId: PHID!, $ids: [ID!]!, $until: DateTime) { snoozeNotifications(workspaceId: $workspaceId, ids: $ids, until: $until) }`,
  deleteNotifications: `mutation DeleteNotifications($workspaceId: PHID!, $ids: [ID!]!) { deleteNotifications(workspaceId: $workspaceId, ids: $ids) }`,
  deleteNotificationsWhere: `mutation DeleteNotificationsWhere($workspaceId: PHID!, $kind: NotificationBulkKind!) { deleteNotificationsWhere(workspaceId: $workspaceId, kind: $kind) }`,
  setAutoWatch: `mutation SetAutoWatch($workspaceId: PHID!, $autoWatch: Boolean) { setAutoWatch(workspaceId: $workspaceId, autoWatch: $autoWatch) }`,
} as const satisfies Record<string, string>;
