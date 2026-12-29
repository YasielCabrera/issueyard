# Index API

This spec is the contract between the UI and a Switchboard: the GraphQL schema of the `issueyard` index subgraph, its administrative mutations, its error convention, and which Switchboard each call goes to. Behaviour belongs to the feature specs, which cite this one for signatures: lists and search in [06](06-views-and-navigation.md), cycles and initiatives in [09](09-planning.md), the inbox and dashboards in [11](11-notifications-and-dashboards.md), accounts, roles and invitations in [04](04-identity-and-access.md), creation flows in [02](02-architecture.md#creating-workspaces-and-projects). Table and column names follow [03](03-domain-model.md#index-tables).

## Summary

- One subgraph, `issueyard`, served at `/graphql/issueyard` on every Switchboard that runs the package: a desktop's local Switchboard, a home and an owner.
- **Queries** read the `issue-index` tables. The few fields that read anything else are listed under [Reads outside the index tables](#reads-outside-the-index-tables). **Subscriptions** push change cursors. **Mutations** are the only fields with the write client, and each one checks the caller before it dispatches.
- Every result is limited to what the caller can read. The caller is the verified request identity, never an argument.
- Errors carry `extensions.code` from the error catalog. Limits are enforced on the server and reported as typed errors.
- The [endpoint routing](#endpoint-routing) table says which Switchboard serves each field group and what the UI does offline.

## How the subgraph is built

- The subgraph is a `Subgraph` class (`ph generate subgraph --name issueyard`) whose `getSchema` declares entries with `schema.query`, `schema.mutation` and `schema.subscription` and types with the `ph` builders. Nobody writes SDL in the code. The SDL below is the normative form of what those entries produce; a test compares the two ([acceptance criterion 1](#acceptance-criteria)).
- Connect calls the subgraph's own route, `/graphql/issueyard`. Subscriptions use `graphql-ws` at `/graphql/subscriptions`, with server-sent events at `/graphql/issueyard/stream` as the transport fallback.
- Switchboard leaves a subgraph out of the supergraph at `/graphql` when one of its root fields, or a type with a different definition, already exists there. The enums shared with the document models are declared with the same members as in [03](03-domain-model.md#shared-types), and `DOCUMENT_MODEL_SUBGRAPHS_ENABLED` is off ([14 §3](14-security.md#3-settings-per-shape)). The own route works either way.
- **Caller.** `request.user` gives the address and app key. A request without a verified identity fails with `UNAUTHENTICATED` on every field except `serverInfo` and `invite`. Exempt paths match a whole path, and Switchboard serves one path per subgraph, so those two fields are also served by a second subgraph, `issueyard-public` at `/graphql/issueyard-public`, which holds nothing else, and only that path is exempt from `REQUIRE_AUTHENTICATED_CALLER` ([14 §2](14-security.md#2-network-exposure), Q34); the subgraph's main path is never exempt. There the two root fields are named `publicServerInfo` and `publicInvite`, with the same types: Switchboard merges every subgraph into `/graphql`, and a root field that two subgraphs serve drops the second subgraph from it.
- **Read filter.** A workspace's rows live under its workspace drive and one drive per restricted project. A resolver finds those drives from `projects.workspace_id`, calls `subgraph.indexAccess(request, driveId)` once per drive, and adds `applyReadableFilter` to every query it runs. A workspace the caller can't read behaves like one that doesn't exist.
- **Reads.** Queries and subscriptions use `subgraph.relationalDb`, which has no write methods, over the tables [03](03-domain-model.md#index-tables) lists. Fields that return document data read documents through `request.clients.read`, and fields that return rows of a Switchboard-private table call a read function of the module that owns it ([Reads outside the index tables](#reads-outside-the-index-tables)).
- **Writes.** Only mutations get `request.clients.write`. A mutation writes documents by dispatching operations, which the Switchboard signs as the bot. It never writes a relational table itself: table writes go through functions exported by the module that owns the table (the allocator's `reserveSlug` and `reserveKey`, the notifier's read, snooze and delete functions, the invitations, devices and replicas modules). Whether code outside a processor can hold a table write handle is [Q30](13-open-questions.md#powerhouse-behavior-to-verify); if it can't, those functions are exported by the owning processor factory's module, which holds the handle in the same process.
- **Time.** Mutations take no `at`. The resolver stamps bot operations from the Switchboard's clock.
- **Cycle state** and every other date comparison that decides state use the server's UTC date. `today` and `timeZone` in the inputs serve only relative date filters and bucketing in the viewer's zone.

## Schema

The block below is the whole read side. Limits written as comments are enforced by the resolver; [14 §9](14-security.md#9-api-limits) owns the numbers and the rate limits.

```graphql
scalar PHID              # Powerhouse document id
scalar OID               # client-generated id of an item inside a document
scalar DateTime
scalar CalendarDate      # YYYY-MM-DD
scalar EthereumAddress   # lowercase
scalar URL
scalar JSONObject        # hostScalars.JSONObject()

# Enums of 03, with the same members.
enum StatusCategory { BACKLOG UNSTARTED STARTED COMPLETED CANCELED }
enum Priority { URGENT HIGH MEDIUM LOW NONE }
enum RelationKind { BLOCKS RELATES DUPLICATES }
enum GitHubIssueState { OPEN CLOSED }
enum Role { OWNER ADMIN MEMBER GUEST }
enum ActorKind { HUMAN AGENT BOT GITHUB }
enum IssueSource { NATIVE GITHUB }
enum AgentAccess { READ_ONLY ISSUES }
enum GitHubAuthKind { APP_USER APP_INSTALLATION PERSONAL_TOKEN GH_CLI }
enum ReviewStatus { DRAFT READY }
enum PlanStatus { ACTIVE ARCHIVED }
enum InitiativeStatus { PROPOSED PLANNED ACTIVE COMPLETED CANCELED }

# ---- Issue lists (06) ----

enum GroupField { NONE STATUS PROJECT ASSIGNEE AGENT PRIORITY CYCLE INITIATIVE }
enum OrderField { MANUAL KEY TITLE STATUS PRIORITY ASSIGNEE ESTIMATE START_DATE DUE_DATE CREATED UPDATED }
enum OrderDirection { ASC DESC }
enum SubIssueRows { ALL TOP_LEVEL }        # TOP_LEVEL leaves out issues that have a parent
enum DateWindowField { DUE START SPAN }     # SPAN: the start..due range overlaps the window

input Ordering { field: OrderField! direction: OrderDirection! }
input DateWindow { field: DateWindowField! from: CalendarDate! to: CalendarDate! }   # both inclusive, at most 1,100 days (three screens of the timeline at quarter scale)

input IssueQuery {
  workspaceId: PHID!
  projectId: PHID                       # null = workspace scope
  filters: [JSONObject!]! = []          # filter sets of 06, AND-ed: the page's fixed or locked set, then the view's set; at most 3
  search: String                        # full text; at most 200 characters
  includeArchived: Boolean! = false
  group: GroupField! = NONE
  subGroup: GroupField! = NONE          # never equal to group, except NONE
  ordering: Ordering!
  subIssues: SubIssueRows! = ALL
  dateWindow: DateWindow
  today: CalendarDate!                  # the viewer's local date, for relative date filters
  timeZone: String!                     # IANA name, for the created, updated and completed date fields
}

type IssueGroup {
  key: String!                          # group key of 06; "all" when group is NONE
  subKey: String                        # null when subGroup is NONE
  count: Int!
  estimateSum: Float                    # null when no project in scope has estimates on
  firstPage: IssuePage                 # set when firstPerGroup > 0, until the response holds 2,000 rows; later groups carry counts only
}
type IssuePage { rows: [IssueRow!]! endCursor: String hasMore: Boolean! }

type IssueRow {
  id: PHID! projectId: PHID!
  number: Int key: String               # both null until the allocator assigns the number
  title: String! statusId: OID! statusCategory: StatusCategory! priority: Priority! sortKey: String!
  assignees: [RowAssignee!]!            # in issue_assignees.position order
  agentId: OID agentUpdatedAt: DateTime  # the agent of the working session updated last, and that update; null 30 minutes after that update (05 "Agent sessions")
  labelIds: [OID!]!
  estimate: Float startDate: CalendarDate dueDate: CalendarDate
  cycleId: OID initiativeId: PHID
  parentId: PHID parentChain: [IssueRef!]!   # ancestors, root first; empty for a top-level issue; at most 8
  childCount: Int! childDoneCount: Int!       # canceled children are in neither number
  relationCount: Int!                   # both directions
  blocked: Boolean!                     # an unfinished, unarchived issue BLOCKS this one
  source: IssueSource! githubRepo: String githubNumber: Int githubState: GitHubIssueState hasConflict: Boolean!
  prStates: [String!]!                  # state of each linked pull request: open, draft, merged, closed
  planCount: Int! readyPlanCount: Int! openPlanCommentCount: Int! commentCount: Int!
  createdAt: DateTime! createdBy: EthereumAddress createdByKind: ActorKind!
  updatedAt: DateTime! statusEnteredAt: DateTime archivedAt: DateTime
  headOperationIndex: Int!
}
type RowAssignee { address: EthereumAddress githubLogin: String }   # exactly one is set
type IssueRef { id: PHID! key: String title: String! }

type SearchHit {
  row: IssueRow!
  rank: Float!
  titleMarked: String                   # title with each hit between U+E000 and U+E001; null in degraded search (06)
  snippet: String                       # description or comment excerpt, marked the same way
  snippetSource: SnippetSource
}
enum SnippetSource { DESCRIPTION COMMENT }

enum RefKind { ISSUE PLAN MOVED DELETED NOT_FOUND }
type RefResult { kind: RefKind! issueId: PHID planId: PHID projectId: PHID key: String }   # key is the current key

type IssueCounts { byStatus: [IdCount!]! byLabel: [IdCount!]! }      # archived issues included
type IdCount { id: OID! count: Int! }

enum IndexState { BUILDING READY ERROR }
type IndexStatus {
  state: IndexState!
  indexed: Int! total: Int!             # issue documents indexed, and issue file nodes in the workspace's drives
  cursor: String!                       # the newest change cursor
  error: String
}

# ---- One issue (05, 07, 09, 11) ----

type RelationRow { id: OID! kind: RelationKind! source: IssueRef! target: IssueRef! sourceStatusCategory: StatusCategory! targetStatusCategory: StatusCategory! }
type IssueCycles { stretches: [CycleStretch!]! cycleIds: [OID!]! carriedOver: Int! }   # cycleIds and carriedOver follow 09 Carry-over history
type CycleStretch { cycleId: OID! enteredAt: DateTime! leftAt: DateTime }
type StatusStretch { statusId: OID! category: StatusCategory! enteredAt: DateTime! leftAt: DateTime }
type PlanRow {
  id: PHID! issueId: PHID! number: Int title: String! reviewStatus: ReviewStatus! status: PlanStatus!
  revision: Int! openCommentCount: Int! updatedAt: DateTime! attachmentIds: [OID!]!
}
type PlanRevision {
  revision: Int! revisionId: OID! title: String! body: String      # body only with withBody
  charsAdded: Int! charsRemoved: Int!                              # against the previous revision
  actor: ActorRef! at: DateTime! operationId: String! restoredFrom: Int
}
type PlanRevisionPage { rows: [PlanRevision!]! endCursor: String hasMore: Boolean! }

type ActorRef { kind: ActorKind! address: EthereumAddress agentId: OID label: String }   # names and avatars come from the workspace document
enum ActivityFamily { CREATED COMMENT STATUS FIELDS PEOPLE LABELS RELATIONS LINKS ATTACHMENTS GITHUB PLAN ARCHIVE MOVE }
type ActivityRow {
  id: ID! issueId: PHID! issueKey: String issueTitle: String! planId: PHID planNumber: Int
  operationId: String! type: String! family: ActivityFamily!       # type is activity.type, for example plan_created
  actor: ActorRef! agentCallId: ID at: DateTime! summary: JSONObject!
}
type ActivityPage { rows: [ActivityRow!]! endCursor: String hasMore: Boolean! }

# ---- Planning (09) ----

enum CycleGroup { PLANNED COMPLETED }       # PLANNED: active and upcoming, oldest first. COMPLETED: newest first
enum CycleState { UPCOMING ACTIVE COMPLETED }
type Progress {
  total: Int! completed: Int! canceled: Int! started: Int!
  totalPoints: Float! completedPoints: Float! canceledPoints: Float! startedPoints: Float! unestimated: Int!
}
type CycleRow {
  id: OID! projectId: PHID! name: String! startDate: CalendarDate! endDate: CalendarDate! completedAt: DateTime
  state: CycleState! progress: Progress! unfinished: Int!
}
type CyclePage { rows: [CycleRow!]! endCursor: String hasMore: Boolean! totalCount: Int! }
type CycleDetail { cycle: CycleRow! count: ScopeNumbers! points: ScopeNumbers! }
type ScopeNumbers {
  scope: Float! started: Float! completed: Float! canceled: Float!
  addedAfterStart: Float! removed: Float! carriedOverIn: Float!
  leftUnfinished: Float                 # completed cycles only
}
type AssigneeProgress { assignee: RowAssignee total: Int! completed: Int! points: Float! completedPoints: Float! }   # assignee null = Unassigned

enum Measure { COUNT POINTS }
enum BurnupSourceKind { CYCLE ACTIVE_CYCLE INITIATIVE ALL }
input BurnupSource { kind: BurnupSourceKind! cycleId: OID initiativeId: PHID }   # the id that kind names is required
enum NoForecastReason { NO_COMPLETIONS NOTHING_LEFT }
type Burnup {
  measure: Measure!                     # COUNT when POINTS was asked and estimates are off
  days: [BurnupDay!]! unestimated: Int!
  endDate: CalendarDate                 # the cycle's end or the initiative's target date
  forecast: BurnupForecast noForecast: NoForecastReason
}
type BurnupDay { date: CalendarDate! scope: Float! started: Float! completed: Float! }
type BurnupForecast { velocity: Float! growth: Float! projected: CalendarDate! optimistic: CalendarDate! pessimistic: CalendarDate! }

enum Health { ON_TRACK AT_RISK OFF_TRACK }
enum NoHealthReason { NO_TARGET_DATE NO_OPEN_WORK STATUS }      # STATUS: completed or canceled initiatives show none
enum InitiativeSort { PRIORITY TARGET PROGRESS HEALTH TITLE OWNER }
type InitiativeRow {
  id: PHID! title: String! status: InitiativeStatus! ownerAddress: EthereumAddress priority: Priority!
  startDate: CalendarDate targetDate: CalendarDate createdAt: DateTime!
  projectIds: [PHID!]!                  # readable projects only
  progress: Progress! health: Health noHealth: NoHealthReason
  elapsed: Float                        # share of the time frame that has passed, 0..1
}
type InitiativePage { rows: [InitiativeRow!]! endCursor: String hasMore: Boolean! statusCounts: [InitiativeStatusCount!]! }
type InitiativeStatusCount { status: InitiativeStatus! count: Int! }
type InitiativeDetail { initiative: InitiativeRow! byProject: [ProjectProgress!]! }
type ProjectProgress { projectId: PHID! progress: Progress! }

# ---- Inbox and dashboards (11) ----

enum NotificationType {                 # the type names of 11, in upper case
  ASSIGNED MENTIONED COMMENTED STATUS_CHANGED REACTED PLAN_READY PLAN_COMMENTED AGENT_STARTED
  GITHUB_CONFLICT SYNC_ERROR EDIT_NOT_APPLIED FORGED_OPERATION SYNC_STUCK
}
input InboxFilter { types: [NotificationType!] projectIds: [PHID!] includeRead: Boolean! = true includeSnoozed: Boolean! = false }
type InboxItem {
  id: ID! type: NotificationType! createdAt: DateTime! readAt: DateTime snoozedUntil: DateTime
  projectId: PHID projectKey: String
  issueId: PHID issueKey: String issueTitle: String issueStatusId: OID issueArchived: Boolean!
  planId: PHID planNumber: Int commentId: OID
  actor: ActorRef! payload: JSONObject!
  excerpt: String                       # from activity.summary, joined on the operation id
}
type InboxPage { rows: [InboxItem!]! endCursor: String hasMore: Boolean! }
type InboxCount { unread: Int! newestCreatedAt: DateTime }
# count: failed jobs; error and at: the newest of them
type NotifierStatus { paused: Boolean! count: Int! error: String at: DateTime }

input WidgetQuery {
  workspaceId: PHID!
  projectId: PHID                       # null = workspace dashboard
  filters: JSONObject                   # one filter set of 06
  today: CalendarDate!
  timeZone: String!
}
type MeasuredValue { value: Float! measure: Measure! }
enum BreakdownBy { STATUS PRIORITY ASSIGNEE LABEL PROJECT }
type BreakdownBar { key: String! label: String! color: String value: Float! }
type ThroughputWeek { weekStart: CalendarDate! created: Int! completed: Int! }
type ThroughputDay { day: CalendarDate! created: Int! completed: Int! }
enum PulseUnit { HOUR DAY WEEK }
enum PulseWho { EVERYONE ME }
type PulseColumn { start: DateTime! cells: [Int!]! }
type RepoConflictCount { projectId: PHID! githubRepo: String! linked: Int! conflicts: Int! }

# ---- Accounts, members and the server (02, 04, 10, 15) ----

type AccountInfo {               # not Account: the account document model generates that type name
  address: EthereumAddress! displayName: String homeUrl: URL! driveId: PHID! documentId: PHID!
  memberships: [Membership!]! devices: [Device!]! createdAt: DateTime!
}
type Membership { id: OID! workspaceId: PHID! driveId: PHID! ownerUrl: URL! slug: String! name: String! joinedAt: DateTime! leftAt: DateTime }
type Device { id: OID! label: String! switchboardKey: String! registeredAt: DateTime! lastSeenAt: DateTime revokedAt: DateTime }
type OwnerMembership {
  workspaceId: PHID! driveId: PHID! slug: String! name: String! role: Role! joinedAt: DateTime!
  restrictedDriveIds: [PHID!]!          # drives of the restricted projects whose roster holds the caller
}
enum MembershipState { MEMBER REMOVED DELETED UNKNOWN }
type MembershipStatus { state: MembershipState! slug: String name: String }
type OwnerDevice { switchboardKey: String! label: String! clientVersion: String registeredAt: DateTime! revokedAt: DateTime }
type BlockingDevice { switchboardKey: String! label: String! accountAddress: EthereumAddress! clientVersion: String }   # null: never reported one
type PendingUpgrade {
  documentType: String! toVersion: Int!   # the model's latest version a release reads
  release: String!                        # the first client release that reads it
  documents: Int!                         # the workspace's documents of the type below toVersion
  failed: Int!                            # of those, the ones whose last upgrade on the owner failed
  blockingDevices: [BlockingDevice!]!     # non-revoked devices of the members below release; empty when nothing but a failure or a pending pass holds it
}
type ForcedUpgrade { upgraded: Int! failed: Int! }
type AgentInfo {
  id: OID! label: String! appKey: String! onBehalfOf: EthereumAddress! access: AgentAccess! revokedAt: DateTime
  lastUsedAt: DateTime                  # newest agent_calls row; null on a replica
}
enum InviteState { VALID EXPIRED SPENT REVOKED }
type Invite {
  id: ID! role: Role! projectIds: [PHID!]! expiresAt: DateTime! maxUses: Int! uses: Int!
  createdBy: EthereumAddress! createdAt: DateTime! revokedAt: DateTime state: InviteState!
  url: String                           # only in the result of createInvite; the token is not stored
}
type InvitePreview { state: InviteState! workspaceName: String workspaceIcon: String workspaceColor: String role: Role inviterName: String }
type ServerInfo {
  version: String! minimumClientVersion: String!
  appKey: String!                       # this Switchboard's did:key
  primaryDriveScope: Boolean!           # this owner supports primary-drive filters
  trustedTeamMode: Boolean!             # roles are advisory (04, D21)
  desktopApp: Boolean!                  # the desktop app's window serves this Switchboard (15 "Links open in the app")
}

type Query {
  # Lists and search. M1 serves listIssues for one project with empty filters, no search and no grouping.
  issueGroups(query: IssueQuery!, firstPerGroup: Int! = 0): [IssueGroup!]!               # firstPerGroup ≤ 100; at most 500 groups
  listIssues(query: IssueQuery!, groupKey: String, subGroupKey: String, first: Int! = 50, after: String): IssuePage!   # first ≤ 500
  listIssueIds(query: IssueQuery!, limit: Int! = 5000): [PHID!]!                            # limit ≤ 5,000; in list order
  issuesByIds(workspaceId: PHID!, ids: [PHID!]!): [IssueRow!]!                              # ≤ 500 ids; unreadable ids are left out
  searchIssues(workspaceId: PHID!, text: String!, projectId: PHID, includeArchived: Boolean! = false, first: Int! = 20): [SearchHit!]!   # text ≤ 200 characters, first ≤ 50
  resolveRef(workspaceId: PHID!, ref: String!): RefResult!                                    # ref ≤ 500 characters
  firstSortKey(workspaceId: PHID!, projectId: PHID!, statusId: OID!): String                  # smallest sort key of the status's unarchived issues; null when it has none
  issueCounts(workspaceId: PHID!, projectId: PHID!): IssueCounts!
  indexStatus(workspaceId: PHID!): IndexStatus!

  # One issue
  issueChildren(workspaceId: PHID!, parentIds: [PHID!]!, includeArchived: Boolean! = false): [IssueRow!]!   # ≤ 100 parents; by parent, then sortKey; 100 rows per parent
  issueRelations(workspaceId: PHID!, issueIds: [PHID!]!): [RelationRow!]!                   # ≤ 500 ids; rows where an id is the source or the target
  issueCycles(workspaceId: PHID!, issueId: PHID!): IssueCycles!
  statusHistory(workspaceId: PHID!, issueId: PHID!): [StatusStretch!]!                       # oldest first
  issuePlans(workspaceId: PHID!, issueId: PHID!, includeArchived: Boolean! = false): [PlanRow!]!
  planRevisions(workspaceId: PHID!, planId: PHID!, revision: Int, withBody: Boolean! = false, first: Int! = 50, after: String): PlanRevisionPage!   # newest first; first ≤ 50
  planActivity(workspaceId: PHID!, issueId: PHID, planId: PHID, first: Int! = 50, after: String): ActivityPage!   # one of issueId, planId; newest first; first ≤ 100

  # Planning
  cycles(workspaceId: PHID!, projectId: PHID!, group: CycleGroup!, first: Int! = 20, after: String): CyclePage!   # first ≤ 100
  cycle(workspaceId: PHID!, projectId: PHID!, id: OID!): CycleDetail
  unfinishedIssueIds(workspaceId: PHID!, projectId: PHID!, cycleId: OID!): [PHID!]!          # ≤ 5,000
  cycleAssignees(workspaceId: PHID!, projectId: PHID!, cycleId: OID!): [AssigneeProgress!]!
  burnup(query: WidgetQuery!, source: BurnupSource!, measure: Measure! = COUNT, days: Int! = 90, forecastWeeks: Int! = 4): Burnup!   # days 30–365, used by ALL; forecastWeeks 1–8
  initiatives(workspaceId: PHID!, projectId: PHID, status: [InitiativeStatus!], ids: [PHID!], sort: InitiativeSort! = PRIORITY, direction: OrderDirection! = ASC, first: Int! = 50, after: String): InitiativePage!   # first ≤ 100
  initiative(workspaceId: PHID!, id: PHID!): InitiativeDetail

  # Inbox and dashboards
  inbox(workspaceId: PHID!, filter: InboxFilter, first: Int! = 50, after: String): InboxPage!   # first 1–100
  inboxItem(workspaceId: PHID!, id: ID!): InboxItem                  # one of the caller's own items, wherever it sits in the list; null when it isn't theirs or is deleted
  inboxCount(workspaceId: PHID!): InboxCount!
  notifierStatus(workspaceId: PHID!): NotifierStatus                 # null unless the caller is an owner or admin
  issueCount(query: WidgetQuery!, measure: Measure! = COUNT): MeasuredValue!
  issueBreakdown(query: WidgetQuery!, by: BreakdownBy!, measure: Measure! = COUNT): [BreakdownBar!]!   # at most 100 bars, largest first, the rest summed under key "other"
  throughput(query: WidgetQuery!, weeks: Int! = 12): [ThroughputWeek!]!                       # weeks 4–52
  throughputDays(query: WidgetQuery!, days: Int! = 12): [ThroughputDay!]!                   # days 7–60, calendar days of query.timeZone ending on query.today
  pulse(query: WidgetQuery!, unit: PulseUnit!, columns: Int!, who: PulseWho! = EVERYONE): [PulseColumn!]!   # columns 1–60
  activityFeed(query: WidgetQuery!, issueId: PHID, actor: EthereumAddress, families: [ActivityFamily!], first: Int! = 20, after: String): ActivityPage!   # first ≤ 100
  githubConflictCounts(workspaceId: PHID!, projectIds: [PHID!]): [RepoConflictCount!]!

  # Accounts, members and the server
  account: AccountInfo                                           # the caller's account on this home; null when it has none
  myMemberships: [OwnerMembership!]!                            # workspaces this Switchboard owns whose rosters hold the caller
  membershipStatus(workspaceId: PHID!, driveId: PHID): MembershipStatus!       # answers a non-member too
  myDevices: [OwnerDevice!]!                                    # the caller's rows in this owner's devices table
  agents(workspaceId: PHID!): [AgentInfo!]!
  invites(workspaceId: PHID!): [Invite!]!                       # admins
  pendingUpgrades(workspaceId: PHID!): [PendingUpgrade!]!       # admins; the models with documents waiting for an upgrade
  invite(token: String!): InvitePreview!                        # no sign-in needed; an unknown token is REVOKED
  serverInfo: ServerInfo!                                       # no sign-in needed
}

enum ChangeKind { ISSUE PROJECT PLAN CYCLE INITIATIVE MEMBER }
type Change { kind: ChangeKind! id: String! projectId: PHID }
type ChangeBatch {
  cursor: String!
  changes: [Change!]!                   # at most 1,000; more than that sets reset
  reset: Boolean!                       # the cursor is older than the 24 h prune, or the index was rebuilt: refetch everything shown
}

type Subscription {
  indexChanges(workspaceId: PHID!, cursor: String, primaryDriveId: PHID): ChangeBatch!   # null cursor starts at the newest change
  inboxChanged(workspaceId: PHID!): InboxCount!
}
```

Rules the SDL can't say:

- **Pages.** `first` and `after` page every list. Cursors are opaque keyset cursors, valid for the same arguments only. For issue lists the key is (group order, sub-group order, ordering value, key number, issue id), so pages stay stable while rows change. The issue id closes the order: a provisional issue has no number, and numbers repeat across projects in a workspace list. A null number sorts last. A cursor from other arguments returns `INVALID_INPUT`.
- **Computed fields.** `blocked`, the child counts, `relationCount`, `parentChain` and `prStates` are computed at query time from `issue_relations`, `issues.parent_id` and `issue_links`. `statusEnteredAt` is the open `status_history` stretch. Cycle state, progress, scope numbers, burn-up, initiative progress and health are computed at query time over the rows the caller can read ([09](09-planning.md), [11](11-notifications-and-dashboards.md#widget-catalog)).
- **`resolveRef`** accepts keys (case-insensitive, including `MOVED_OUT` numbers), provisional keys, plan keys, document ids, `owner/repo#n`, and GitHub issue and pull request URLs. A key `KEY-n` resolves in this order:
  1. The project whose key is `KEY`, ignoring case, among the workspace's `projects` rows.
  2. The `issue_keys` rows for (project, `n`) of issues the caller can read. An `ACTIVE` row returns `ISSUE`. Two `ACTIVE` rows, a duplicate not yet repaired, return the keeper: the earlier `assigned_at`, then the smaller issue id ([02](02-architecture.md#duplicate-numbers)). With no `ACTIVE` row, the newest `MOVED_OUT` row returns `MOVED` with the issue's current key. With only a `DELETED` row, it returns `DELETED`.
  3. With no row, the owner asks the allocator's `lookupNumber` (below) and returns what its row says; any other Switchboard returns `NOT_FOUND`.

  The rows come from the issues' own `number` and `formerNumbers`, so a desktop resolves every key of every issue it holds offline, moved keys included. A device that never received an issue, or never saw its deletion, returns `NOT_FOUND` for its key. A browser-only Connect asks the owner ([Endpoint routing](#endpoint-routing)). No project document is read. A provisional key (`IY-·k3f9`) matches the issues of that project whose document id starts with the fragment, numbered or not; none, or more than one, returns `NOT_FOUND`. An issue the caller can't read returns `NOT_FOUND` ([03](03-domain-model.md#identifiers-and-references)).
- **Single-drive clients** send the primary drive ID in `X-Issueyard-Drive-Id` on workspace list and search requests and in `primaryDriveId` on the subscription. An ID that does not match the workspace returns `NOT_FOUND`. A matching ID narrows the authorized result to the primary drive. The server rechecks permissions before each subscription batch. Omit both for the standalone client's authorized set.
- **`indexChanges`** reads the `index_changes` table. A subscriber without a cursor first receives its authorized starting cursor with no changes and `reset: false`. Browser lists refresh once at this cursor, or at the first successful poll, to pick up edits indexed between their initial read and subscription. Each subsequent event carries the changes after the subscriber's cursor that the caller can read. `NOTIFICATION` rows never appear in it. They drive `inboxChanged`, which pushes only when the caller's own rows change. One of each subscription per connection.
- **`indexStatus.cursor`** lets a client that has no working subscription detect change by polling: a cursor different from the last one seen means "refetch what is shown" ([06](06-views-and-navigation.md#live-refresh)).
- **`agents.lastUsedAt`** comes from `agent_calls`, a Switchboard-private table that the subgraph reads through a function of the agent-gateway module, like every private table ([03](03-domain-model.md#index-tables), Q30). The rest of an agent's settings (the GitHub switch, expiry, default project) are in the workspace document, which Connect already holds.
- **`membershipStatus`** returns `MEMBER` when a roster holds the caller, `REMOVED` when the workspace exists here and no roster does, `DELETED` while the deleted workspace's slug reservation is held (30 days), and `UNKNOWN` otherwise. `slug` and `name` are set for `MEMBER` only.
- **`myMemberships`** finds the caller's workspaces in the `members` table, then reads each workspace document and its rosters for the name, slug, role and restricted drives.

### Reads outside the index tables

Every other field reads only the tables of [03](03-domain-model.md#index-tables) through `subgraph.relationalDb`.

| Field | Also reads | How |
|---|---|---|
| `agents` (`lastUsedAt`) | `agent_calls`, the MCP server's table | A function of the agent-gateway module. Null on a replica, which has no such table. |
| `resolveRef` | On the owner only, the allocator's `issue_numbers` row for a key that `issue_keys` doesn't hold: a number superseded by a move before it arrived, or a deletion this index never saw | `lookupNumber` of the allocator module ([02](02-architecture.md#functions-other-code-calls)), only when `issue_keys` has no row |
| `indexStatus` | The `issue-index` processor's error rows and its progress against the documents it has claimed for `state` and `error`; no lock gates `onOperations` ([02](02-architecture.md#processor-instances), Q31); the issue file nodes of the workspace's drives for `total` | The processor module's status function; `request.clients.read` |
| `account` | The caller's account document | `request.clients.read` |
| `myMemberships`, `membershipStatus` | Workspace documents and rosters; for `DELETED`, the slug reservation | `request.clients.read`; the allocator module |
| `myDevices` | The owner's `devices` table | The devices module |
| `invites`, `invite` | The owner's invites table, and the workspace document for the preview | The invitations module |
| `pendingUpgrades` | One read of the `document` scope of the workspace's documents for every model in `MODEL_RELEASES`, after any pass in flight for the workspace; nothing once the owner found the workspace up to date | The upgrade gate (`subgraphs/issueyard/upgrade-gate.ts`), with the rosters, the owner's `devices` table and the documents whose last upgrade failed |
| `inbox`, `inboxItem`, `inboxCount`, `inboxChanged` | The notifier's `notifications` rows, which the notifier's processor module owns ([03](03-domain-model.md#index-tables)) | The module's query builder over `subgraph.relationalDb`. `excerpt` joins `activity.summary`. |
| `notifierStatus` | The notifier's `notifier_errors` rows, for the failed-job count, error and time | A function of the notifier module. Null for anyone but an owner or admin. |
| `serverInfo` | The build's version and configuration | — |

A module's read function runs in the same process as the subgraph, like the write functions mutations call. Whether the subgraph can call it is part of [Q30](13-open-questions.md#powerhouse-behavior-to-verify).

### Milestones of the read side

| From | Fields |
|---|---|
| M1 | `listIssues` (one project, no filters, search or grouping), `resolveRef`, `firstSortKey`, `issueChildren`, `issueRelations`, `issueCounts`, `indexStatus`, `account`, `serverInfo` |
| M2 | `issueGroups`, the full `listIssues`, `listIssueIds`, `issuesByIds`, `searchIssues`, `indexChanges` |
| M3 | `githubConflictCounts` |
| M4 | `issuePlans`, `planRevisions`, `planActivity`, `agents` |
| M5 | `cycles`, `cycle`, `unfinishedIssueIds`, `cycleAssignees`, `issueCycles`, `burnup`, `initiatives`, `initiative`, `activityFeed` (the initiative Progress tab reads it, [09](09-planning.md)) |
| M6 | `inbox`, `inboxItem`, `inboxCount`, `notifierStatus`, `inboxChanged`, `issueCount`, `issueBreakdown`, `throughput`, `throughputDays`, `pulse`, `statusHistory` |
| M8 | `myMemberships`, `membershipStatus`, `myDevices`, `invites`, `invite` |
| M9 | `pendingUpgrades` |

Until M2 builds `issue_links`, `status_history` and `index_changes`, the M1 fields that read them answer with fixed values: `IssueRow.prStates` is `[]`, `statusEnteredAt` is null, and `indexStatus.cursor` is the sum of every `head_operation_index` as a string (`"0"` for an empty index), which changes whenever the index applies an operation. The M1 list refetches when the reactor subscription reports a change to a document it shows and when that cursor changes.

## Administrative mutations

```graphql
input AccountImport { preferences: JSONObject memberships: [MembershipInput!] }   # from the account's previous home
input MembershipInput { workspaceId: PHID! driveId: PHID! ownerUrl: URL! slug: String! name: String! }
input DeviceInput { id: OID! label: String! switchboardKey: String! clientVersion: String! }   # label 1–60 characters
input CreateWorkspaceInput { name: String! slug: String! requestId: String }                        # name 1–80; slug per 03 and 12 §6.1
type CreateWorkspaceResult { workspaceId: PHID! driveId: PHID! slug: String! }
input CreateProjectInput { workspaceId: PHID! key: String! name: String! restricted: Boolean! = false icon: String color: String }
type CreateProjectResult { projectId: PHID! driveId: PHID! key: String! }
enum MovePhase { PREPARE FREEZE FINALIZE CANCEL }
type SwitchboardRef { address: EthereumAddress appKey: String! url: URL }
type MoveStatus { phase: MovePhase! switchboard: SwitchboardRef pendingOperations: Int! error: String }
input SetRoleInput { workspaceId: PHID! address: EthereumAddress! role: Role! projectIds: [PHID!] }   # projectIds: restricted projects the member may read; null leaves them as they are
input CreateInviteInput { workspaceId: PHID! role: Role! projectIds: [PHID!] expiresInDays: Int! = 7 maxUses: Int! = 1 }   # 1–30 days, 1–100 uses
input AgentGrantInput { workspaceId: PHID! access: AgentAccess! mayPostToGitHub: Boolean! defaultProjectId: PHID projectIds: [PHID!] }   # projectIds: null for every project
input ApproveAgentInput { pairingId: ID! fingerprint: String! grants: [AgentGrantInput!] }   # grants: the workspaces of a new agent; none for a renewal
input AddGitHubConnectionInput { workspaceId: PHID! id: OID! grantId: ID! }       # grantId: a token grant the caller completed through the GitHub routes of 08
type GitHubConnectionInfo { id: OID! host: String! kind: GitHubAuthKind! accountLogin: String! ownerAddress: EthereumAddress! createdAt: DateTime! }
enum NotificationBulkKind { READ COMPLETED_ISSUES }

type Mutation {
  # Account registry (home)
  createAccount(import: AccountImport): AccountInfo!
  changeHome(homeUrl: URL!): AccountInfo!                            # on the old home
  addMembership(input: MembershipInput!): AccountInfo!
  removeMembership(workspaceId: PHID!, driveId: PHID, membershipId: OID, ownerUrl: URL): AccountInfo!
  setAccountName(displayName: String!): AccountInfo!
  registerDevice(input: DeviceInput!): Boolean!
  revokeDevice(switchboardKey: String!): Boolean!

  # Replicas (local Switchboard)
  attachReplica(ownerUrl: URL!, driveId: PHID!, membershipId: OID, expectedAppKey: String): Boolean!   # membershipId is null for the account's home drive
  detachReplica(driveId: PHID!): Boolean!

  # Workspaces and projects (owner)
  createWorkspace(input: CreateWorkspaceInput!): CreateWorkspaceResult!
  setWorkspaceSlug(workspaceId: PHID!, slug: String!): String!
  deleteWorkspace(workspaceId: PHID!, confirmSlug: String!): Boolean!
  moveWorkspace(workspaceId: PHID!, phase: MovePhase!, peerUrl: URL!): MoveStatus!
  createProject(input: CreateProjectInput!): CreateProjectResult!
  setProjectKey(workspaceId: PHID!, projectId: PHID!, key: String!): String!
  deleteWorkspaceDocument(workspaceId: PHID!, documentId: PHID!): Boolean!   # not deleteDocument: the host's reactor subgraph owns that root field
  forceUpgrade(workspaceId: PHID!, documentType: String!): ForcedUpgrade!   # how many it upgraded, and how many failed

  # Members (owner)
  setHandle(workspaceId: PHID!, handle: String!): String!
  setMemberName(workspaceId: PHID!, displayName: String!): String!
  setAutoWatch(workspaceId: PHID!, autoWatch: Boolean): Boolean                   # null = follow the workspace default
  setMemberGitHub(workspaceId: PHID!, address: EthereumAddress, connectionId: OID): Boolean!
  setRole(input: SetRoleInput!): Role!
  removeMember(workspaceId: PHID!, address: EthereumAddress!): Boolean!
  leaveWorkspace(workspaceId: PHID!): Boolean!
  createInvite(input: CreateInviteInput!): Invite!
  revokeInvite(workspaceId: PHID!, id: ID!): Boolean!
  acceptInvite(token: String!, displayName: String): OwnerMembership!

  # Agents and GitHub (owner)
  approveAgent(input: ApproveAgentInput!): [AgentInfo!]!            # one per workspace the agent works in
  grantAgent(agentId: OID!, grant: AgentGrantInput!): AgentInfo!
  revokeAgent(workspaceId: PHID!, agentId: OID!): Boolean!
  addGitHubConnection(input: AddGitHubConnectionInput!): GitHubConnectionInfo!
  removeGitHubConnection(workspaceId: PHID!, id: OID!): Boolean!

  # Sync (the Switchboard that holds the dead letter)
  clearDeadLetter(remoteName: String!, id: String!): Boolean!

  # Notifications (owner). Each returns the number of rows changed; ids ≤ 500
  setNotificationsRead(workspaceId: PHID!, ids: [ID!]!, read: Boolean!): Int!
  markAllNotificationsRead(workspaceId: PHID!, filter: InboxFilter): Int!
  snoozeNotifications(workspaceId: PHID!, ids: [ID!]!, until: DateTime): Int!    # null unsnoozes
  deleteNotifications(workspaceId: PHID!, ids: [ID!]!): Int!
  deleteNotificationsWhere(workspaceId: PHID!, kind: NotificationBulkKind!): Int!
  retryNotifier(workspaceId: PHID!): Int!                            # owners and admins; the number of failed jobs that went through

  # Only if Q18 fails (05, 07)
  editComment(workspaceId: PHID!, issueId: PHID!, id: OID!, body: String!): Boolean!
  deleteComment(workspaceId: PHID!, issueId: PHID!, id: OID!): Boolean!
  deletePlanComment(workspaceId: PHID!, planId: PHID!, id: OID!): Boolean!
}
```

Every mutation can also return `UNAUTHENTICATED`, `RATE_LIMITED` and `CLIENT_TOO_OLD`; every mutation that takes a workspace can return `NOT_FOUND` and `NOT_OWNER` ([Errors](#errors)). The table lists the rest. Roles are checked in the resolver in every mode, trusted-team mode included ([04](04-identity-and-access.md)). "Account" means the authenticated caller acting on their own account.

| Mutation | Inputs | Caller | Does and returns | Errors | From |
|---|---|---|---|---|---|
| `createAccount` | Optional `import` (M8: the account exported from a previous home, [04](04-identity-and-access.md#changing-home)) | Account. On a hosted home the address must pass `ISSUEYARD_ALLOWED_ACCOUNTS` (D19). | Creates the home drive and the `account` document (`INIT_ACCOUNT`), and writes the imported preferences and memberships into it. An existing account is returned unchanged and `import` is ignored. | `ACCOUNT_NOT_ALLOWED` | M1; the `import` argument M8 |
| `changeHome` | The new home's URL | Account, on the **old** home, after `createAccount` with `import` succeeded on the new one ([04](04-identity-and-access.md#changing-home)). | Dispatches `SET_HOME` on its copy of the account document, so the account's other devices learn the new home, and from then on answers this account's mutations with `NOT_HOME`. Returns the account. | `ACCOUNT_NOT_FOUND` | M8 |
| `addMembership` | One membership | Account, on its home | `ADD_MEMBERSHIP`; a membership for the same workspace is refreshed (`UPDATE_MEMBERSHIP`), so a retry is harmless. | `ACCOUNT_NOT_FOUND` | M8 |
| `removeMembership` | `workspaceId` | Account, on its home | `REMOVE_MEMBERSHIP` (sets `leftAt`). | `ACCOUNT_NOT_FOUND`, `MEMBERSHIP_NOT_FOUND` | M8 |
| `setAccountName` | Display name | Account, on its home | Upgrades the account document to v3 when it is older, then `SET_DISPLAY_NAME` with the trimmed name ([04](04-identity-and-access.md#first-run)). Returns the account. | `ACCOUNT_NOT_FOUND`, `DISPLAY_NAME_INVALID` | M9 |
| `registerDevice` | Device id, label, Switchboard key, client version | Account. Connect calls it on the home and on every owner in the registry. | Home: `REGISTER_DEVICE`. Owner: a row in its `devices` table. A known key refreshes the client version and, at most daily, `lastSeenAt` (`TOUCH_DEVICE`). | `ACCOUNT_NOT_FOUND` (home), `DEVICE_REVOKED`, `DUPLICATE_DEVICE` (home: the account document already lists the id under another key) | M8 |
| `revokeDevice` | Switchboard key | Account, on the home and every owner | Home: `REVOKE_DEVICE`. Owner: marks the row revoked, calls `invalidateCredential`, and roster sync drops the key ([04](04-identity-and-access.md#devices)). | `DEVICE_NOT_FOUND` | M8 |
| `attachReplica` | Owner URL, drive id, membership id | The local Switchboard's signed-in account | Adds the remote (`this.syncManager.add`), which the sync manager keeps across restarts, and records it in the `replicas` table, the record `detachReplica` uses (Q26, S1). Idempotent. | `INVALID_INPUT` (URL not `https` or loopback) | M8 |
| `detachReplica` | Drive id | The local account | Removes the remote, its record and the replicated drive. | — | M8 |
| `createWorkspace` | Name, slug and optional `requestId`. Retry the same name and slug with the same caller and ID to resume after interruption. | Account; allowlisted on a hosted Switchboard | The steps of [02](02-architecture.md#creating-workspaces-and-projects). The creator's profile takes the account's name when this Switchboard is its home (M9). When this Switchboard is also the caller's home, it records the membership itself; otherwise Connect calls `addMembership` on the home. Returns ids and slug. | `NAME_INVALID`, `SLUG_INVALID`, `SLUG_TAKEN`, `ACCOUNT_NOT_ALLOWED` | M1 |
| `setWorkspaceSlug` | Slug | Admin | Reserves the slug (`reserveSlug`), dispatches `SET_WORKSPACE_SLUG`, releases the old slug after 30 days. Returns the slug. | `SLUG_INVALID`, `SLUG_TAKEN` | M8 |
| `deleteWorkspace` | The slug, typed | Owner | [04](04-identity-and-access.md#deleting-a-workspace). | `CONFIRMATION_MISMATCH` | M8 |
| `moveWorkspace` | Phase, the other Switchboard's URL | Owner of the workspace; on the cloud home the address must pass the allowlist; `FREEZE` on the desktop only for the account the desktop is signed in as | One step of the move in [02](02-architecture.md) (D20). `PREPARE` on the cloud home starts replication and returns the identity to put in `SET_SWITCHBOARD`. `FREEZE` on the desktop stops its authoritative jobs and adds a remote per drive that pushes it to the cloud with the desktop's bearer token; `CANCEL` and the desktop's `FINALIZE` remove those remotes. `FINALIZE` on the cloud home, after `SET_SWITCHBOARD` has replicated, rebuilds the private tables and takes ownership. `CANCEL` undoes `PREPARE` and `FREEZE`. | `ACCOUNT_NOT_ALLOWED`, `SLUG_TAKEN`, `MOVE_NOT_READY` (pending sync, the switchboard change missing, or a desktop that isn't signed in), `MOVE_FINAL` (a cancel after the switchboard change) | M8 |
| `createProject` | Key, name, restricted, icon, color | Admin | The steps of [02](02-architecture.md#creating-workspaces-and-projects). | `KEY_INVALID`, `DUPLICATE_KEY`, `NAME_INVALID`, `COLOR_INVALID`, `ICON_INVALID` ([tile icon](03-domain-model.md#tile-icons)), `RESTRICTED_UNAVAILABLE` (before M8, and in trusted-team mode) | M1 |
| `setProjectKey` | Key | Admin | Reserves the key, dispatches `SET_PROJECT_KEY` and `UPDATE_PROJECT_ENTRY`. Returns the key. | `KEY_INVALID`, `DUPLICATE_KEY`, `KEY_FIXED` | M1 |
| `deleteWorkspaceDocument` | Document id | By kind (P18): an issue's creator or an admin; members for plans, initiatives, dashboards and shared views; the owner of a private view | Deletes the document and removes its file node. Refuses an issue whose `github` is set: a linked issue stops tracking first ([05](05-issues.md#delete)). | `DOCUMENT_KIND_UNSUPPORTED` (any other type), `ISSUE_LINKED` (from M3) | M1 |
| `forceUpgrade` | Document type | Admin | Upgrades the workspace's documents of the type to the model's latest released version although devices of `pendingUpgrades` lag, after any pass in flight for the workspace ([15](15-deployment-and-operations.md#upgrades-and-version-skew)). The lagging devices refuse the upgraded documents until they update. Returns how many it upgraded and how many failed; a failed one stays in `pendingUpgrades`. Stops before the next document once the workspace is moving. | `INVALID_INPUT` (a type with no released upgrade), `WORKSPACE_MOVING` (the workspace is moving to another Switchboard) | M9 |
| `setHandle` | Handle | Any member, for their own profile | `UPSERT_MEMBER_PROFILE`. Returns the handle. | `HANDLE_INVALID`, `DUPLICATE_HANDLE` | M1 |
| `setMemberName` | Display name | Any member, for their own profile | `UPSERT_MEMBER_PROFILE` with the trimmed name. A handle that is still the address stand-in becomes one made from the name, with `-2`, `-3` added when another member has it; a chosen handle stays. When the profile already has the name and the handle would stay, it writes nothing. Returns the handle. Connect calls it at every start ([04](04-identity-and-access.md#first-run)). | `DISPLAY_NAME_INVALID` | M9 |
| `setAutoWatch` | `true`, `false` or `null` | Any member, for their own profile | `UPSERT_MEMBER_PROFILE` with `autoWatch` (D22). Returns the stored value. | — | M6 |
| `setMemberGitHub` | A connection id, or `null` to clear | A member with their own connection; an admin may only clear another member's mapping | `SET_MEMBER_GITHUB` with the login and user id GitHub reports for that connection. They never come from arguments. | `CONNECTION_NOT_FOUND`, `MEMBER_NOT_FOUND` | M3 |
| `setRole` | Address, role, restricted projects | Admin. Only an owner makes or unmakes an owner. | Moves the address between rosters and updates restricted project rosters. An address in no roster is added, with a profile and a handle (P21). Returns the role. | `LAST_OWNER`, `ROLE_UNAVAILABLE` (guest in trusted-team mode), `PROJECT_NOT_FOUND` | M8 |
| `removeMember` | Address | Admin; an owner to remove an owner | [04](04-identity-and-access.md#removing-a-member). | `MEMBER_NOT_FOUND`, `LAST_OWNER` | M8 |
| `leaveWorkspace` | — | Any member, for themselves | The same cleanup as `removeMember`. Connect then calls `removeMembership` on the home. | `LAST_OWNER` | M8 |
| `createInvite` | Role, projects, expiry, uses | Admin; an owner for an owner invite | Stores the token's hash and returns the invite with its `url`, once. | `ROLE_UNAVAILABLE`, `PROJECT_NOT_FOUND`, `LIMIT_EXCEEDED` | M8 |
| `revokeInvite` | Invite id | Admin | Marks it revoked. | `INVITE_NOT_FOUND` | M8 |
| `acceptInvite` | Token, optional display name | Any signed-in account; on a hosted owner no allowlist applies | Adds the caller to the rosters and writes the profile, named with the display name when one is given ([04](04-identity-and-access.md#invitations)). A caller who is already a member gets their membership and spends no use. | `INVITE_INVALID`, `INVITE_EXPIRED`, `INVITE_SPENT`, `DISPLAY_NAME_INVALID` | M8; the `displayName` argument M9 |
| `approveAgent` | Pairing id, key fingerprint, and for a new agent its grants: workspace, access level, GitHub switch, default project | The member who made the pairing code, a member of every granted workspace this Switchboard owns | Checks the delegation, then `REGISTER_AGENT` under one agent id in each granted workspace, or `UPDATE_AGENT` with the new expiry in every workspace that still grants a renewed agent ([10](10-agent-api.md#pairing)). | `PAIRING_NOT_FOUND`, `PAIRING_EXPIRED`, `FINGERPRINT_MISMATCH`, `DELEGATION_MISSING`, `DUPLICATE_AGENT_KEY`, `AGENT_NOT_FOUND`, `INVALID_INPUT` | M4 |
| `grantAgent` | Agent id, one grant | The agent's member, a member of the granted workspace this Switchboard owns | `REGISTER_AGENT` with the agent's key and id in a workspace it doesn't work in yet, after checking the delegation; `UPDATE_AGENT` with the grant's access level, GitHub switch and default project in one it works in ([10](10-agent-api.md#pairing)). | `AGENT_NOT_FOUND`, `AGENT_REVOKED`, `DELEGATION_MISSING`, `DUPLICATE_AGENT_KEY` | M4 |
| `revokeAgent` | Workspace id, agent id | The agent's member, or an admin | `REVOKE_AGENT` in that workspace, `invalidateCredential`, drops the agent's prepared batches there. | `AGENT_NOT_FOUND` | M4 |
| `addGitHubConnection` | Connection id, grant id | Any member, for a grant they completed; an admin for an app installation | `ADD_GITHUB_CONNECTION` with host, kind, login and `secretRef` taken from the grant ([08](08-github-sync.md#authentication)). No token travels in GraphQL. | `GRANT_NOT_FOUND`, `DUPLICATE_CONNECTION` | M3 |
| `removeGitHubConnection` | Connection id | The connection's owner, or an admin | `REMOVE_GITHUB_CONNECTION`; drops the token when no other connection uses it. Repositories bound through it pause ([08](08-github-sync.md#authentication)). | `CONNECTION_NOT_FOUND` | M3 |
| `clearDeadLetter` | Remote name, dead letter id | An address in `ADMINS` | `this.syncManager.clearDeadLetter` ([14 §10](14-security.md#10-sync-safety)). | `DEAD_LETTER_NOT_FOUND` | M1: Q17 found the dead-letter model, which [05](05-issues.md#changes-that-didnt-apply) needs |
| `setNotificationsRead`, `markAllNotificationsRead`, `snoozeNotifications`, `deleteNotifications`, `deleteNotificationsWhere` | See the SDL | Any member; they touch only the caller's rows, and ids of other people's rows are skipped | [11](11-notifications-and-dashboards.md#inbox). Delete is soft. Return the number of rows changed. | `LIMIT_EXCEEDED`, `INVALID_INPUT` (`until` in the past) | M6 |
| `retryNotifier` | — | An owner or an admin | Reprocesses the failed operations of the notifier for the workspace ([11](11-notifications-and-dashboards.md#how-the-notifier-works)) and returns how many went through. It never rewinds a snapshot. | `FORBIDDEN` (`requiredRole: ADMIN`) | M6 |
| `editComment`, `deleteComment` | Issue, comment id, body | The comment's author. Only if [Q18](13-open-questions.md#powerhouse-behavior-to-verify) fails. | Bot-signed `EDIT_COMMENT` or `DELETE_COMMENT` after the author check ([05](05-issues.md#comments)). | `COMMENT_NOT_FOUND`, `NOT_COMMENT_AUTHOR`, `COMMENT_EMPTY`, `COMMENT_TOO_LONG` | Not built: Q18's failing part doesn't touch them ([13](13-open-questions.md#spike-outcomes-and-what-ships)) |
| `deletePlanComment` | Plan, comment id | The comment's author. Only if Q18 fails. | Bot-signed `DELETE_PLAN_COMMENT` ([07](07-plans.md)). | `COMMENT_NOT_FOUND`, `NOT_COMMENT_AUTHOR` | Not built, as `editComment` |

A mutation that dispatches waits for `write.readable`, so a document read sent after it returns sees the change. Processor tables are eventually consistent and `readable` doesn't wait for them (docs, How the reactor stores documents), so the mutation then waits for the index too: it polls `head_operation_index` on the main row of each document it created or changed, for at most 2 seconds, and returns either way. A query sent after the mutation returns therefore finds the new project or workspace in the index in the normal case, and `indexStatus` brings a list up to date in the rare case that the wait ran out. Operations a client dispatches itself carry no such wait; lists pick them up through the refresh rules of [06](06-views-and-navigation.md#live-refresh). When a reducer refuses the operation, the mutation fails with the reducer error's own code.

Creating a pairing code, the GitHub device flow, pasting a token and uploading files are HTTP routes, not fields of this subgraph ([10](10-agent-api.md#pairing), [08](08-github-sync.md#authentication), [05](05-issues.md#attachments)).

## Errors

One convention for every field:

- A failed field returns a GraphQL error whose `extensions.code` is a `SCREAMING_SNAKE_CASE` code from `errors.json` ([17](17-engineering-conventions.md#error-catalog)). `message` is English for logs; the UI shows the catalog sentence for the code.
- A reducer error that surfaces through a mutation keeps its code (`DuplicateHandle` → `DUPLICATE_HANDLE`).
- Nothing reveals what the caller can't read. A workspace, project, issue or plan outside the caller's access gives `NOT_FOUND`, or is left out of a list, never `FORBIDDEN`.
- A partial result is never returned for one field: a field either resolves or fails.

| Code | When | Extensions |
|---|---|---|
| `UNAUTHENTICATED` | No verified identity | — |
| `FORBIDDEN` | The caller can read the target but lacks the role | `requiredRole` |
| `NOT_FOUND` | The target doesn't exist or the caller can't read it | `kind` |
| `INVALID_INPUT` | An argument is malformed: a filter set that isn't an object, a cursor from other arguments, `subGroup` equal to `group`, a `BurnupSource` without its id | `argument` |
| `HOST_NOT_ALLOWED` | A GitHub host outside `ISSUEYARD_GITHUB_HOSTS`, or one that resolves to a private or link-local address ([14 §7](14-security.md#7-github-integration-hardening)) | — |
| `ENV_NOT_ALLOWED` | An `env:` secret reference other than `GH_TOKEN` or `GITHUB_TOKEN` | — |
| `RECONNECT_NEEDED` | GitHub refuses the connection's token and no other token is available: a refresh answered `bad_refresh_token`, or a `401` after a re-read ([08](08-github-sync.md#authentication)). The GitHub routes answer it with `409`. | — |
| `GITHUB_UNAVAILABLE` | GitHub can't be reached, or answered a failure the route can't map to another code. The GitHub routes answer it with `502`. | — |
| `LIMIT_EXCEEDED` | An argument is over its limit (`first`, `ids`, `text`, `filters`, `firstPerGroup`, `limit`), or a connection that already has an `indexChanges` subscription opens a second (`argument: "indexChanges"`, `limit: 1`) | `argument`, `limit` |
| `RATE_LIMITED` | Over a rate limit of [14 §9](14-security.md#9-api-limits) | `retryAfter` (seconds) |
| `QUERY_TIMEOUT` | The index query passed the 5 s statement timeout | — |
| `NOT_OWNER` | The field needs the workspace's owner and this Switchboard replicates it | `ownerUrl` |
| `SERVER_SIGNED_OUT` | The mutation needs the Switchboard to sign as the workspace's bot, and its own key has no valid Renown credential, so it is signed in as nobody ([15](15-deployment-and-operations.md#bot-identity)). On a desktop the app asks the owner to approve the key again, at its start and when they approve or renew an agent ([10](10-agent-api.md#expiry-and-revocation)) | — |
| `NOT_HOME` | An account field was called on a Switchboard whose copy of the caller's account document names another home. A Switchboard with no account document for the caller answers `ACCOUNT_NOT_FOUND` instead | `homeUrl`, when this Switchboard was the account's home before a `changeHome` |
| `CLIENT_TOO_OLD` | The `X-Issueyard-Client-Version` header is missing or below the server's minimum (`MIN_CLIENT_VERSION`, or `ISSUEYARD_MIN_CLIENT_VERSION` when set) ([15](15-deployment-and-operations.md#upgrades-and-version-skew)). Queries still answer; mutations are refused. | `minimumClientVersion` |

The other codes are in the mutation table. A client treats an unknown code as a failure with Retry.

## Endpoint routing

The account registry gives Connect three kinds of URL: the **local** Switchboard (a desktop's own, on loopback), the account's **home**, and each workspace's **owner** (`Membership.ownerUrl`). In the solo shape all three are the local Switchboard. A browser-only Connect has no local Switchboard and sends everything to the owner or the home.

| Field group | Endpoint | Offline from that endpoint | UI message |
|---|---|---|---|
| Lists, counts and search (`issueGroups`, `listIssues`, `listIssueIds`, `issuesByIds`, `searchIssues`, `resolveRef`, `firstSortKey`, `issueCounts`, `indexStatus`, `indexChanges`) | Local Switchboard on desktop. The verified owner in a browser. | Desktop retains its index. Web clients list, search and filter documents already in the local Reactor. | Indicate the local scope. An authorized issue still arriving opens automatically when present. |
| Issue side data: `issueChildren`, `issueRelations`, `issueCycles`, `statusHistory`, `issuePlans`, `planRevisions`, `planActivity` | As lists | As lists; the section shows the last data it loaded | "Sub-issues need a connection" and the same form per section |
| Cycles, initiatives and dashboards: `cycles`, `cycle`, `unfinishedIssueIds`, `cycleAssignees`, `burnup`, `initiatives`, `initiative`, `issueCount`, `issueBreakdown`, `throughput`, `throughputDays`, `pulse`, `activityFeed`, `githubConflictCounts` | As lists | Desktop: works. Browser-only: widgets keep their last data; a first load needs the connection. | "Offline · updated 10:42" |
| Inbox: `inbox`, `inboxItem`, `inboxCount`, `notifierStatus`, `inboxChanged`, the notification mutations and `retryNotifier` | Owner | The last loaded list, read-only; the badge keeps its last count | "Offline. The inbox shows what was loaded last." |
| `agents` | Owner (a replica answers without `lastUsedAt`) | The workspace document's agent list, without last use | — |
| Workspace administration: every mutation under "Workspaces and projects", "Members" and "Agents and GitHub", including `deleteWorkspaceDocument`, `forceUpgrade` and the Q18-fallback mutations; `invites`, `pendingUpgrades` | Owner | Controls are disabled with a tooltip | "This needs a connection to *host*." |
| `myMemberships`, `membershipStatus`, `myDevices`, `invite`, `acceptInvite` | Each owner in the registry (for an invite, the owner in the link) | Skipped; retried at the next start | — |
| Account registry: `account`, `createAccount`, `changeHome`, `addMembership`, `removeMembership`, `setAccountName` | Home | Reads come from the replicated home drive; writes are disabled | "Connect to *home* to change this." |
| `setMemberName` | The owner of every live membership, at its current URL | Skipped after 10 s; sent again at the next start | — |
| `registerDevice`, `revokeDevice` | Home, then every owner in the registry | Unreached owners are retried at each start until they answer | "Sign-out hasn't reached *host* yet." |
| `attachReplica`, `detachReplica` | Local Switchboard | Never offline | — |
| `moveWorkspace` | The desktop owner and the cloud home | The move doesn't start | "Moving needs a connection to *home*." |
| `clearDeadLetter` | The Switchboard whose remote holds the dead letter | — | — |
| `serverInfo` | Every Switchboard Connect talks to, at start | The version check is skipped for that Switchboard | — |
| Attachment bytes (not GraphQL) | Owner's attachment service; a replica proxies to it (Q35) | Attaching is disabled; cached images still show | "Attachments need a connection to *host*." |

- A field sent to the wrong Switchboard fails with `NOT_OWNER` or `NOT_HOME`; Connect uses `ownerUrl` from the error to correct a stale registry entry.
- Writes to issues, plans and every other document are operations through Connect's reactor client, not calls to this API, so they work offline everywhere: on the web the browser reactor holds them until it is online, and on the desktop they go to the local Switchboard ([02](02-architecture.md#write-path)).
- A browser may attach multiple owners. Resolve each request against the selected workspace ID, drive ID and verified owner. [Q22](../spikes/q22/README.md) covers owners sharing the same slug and issue key.

## Acceptance criteria

1. [M1] The SDL that the `issueyard` subgraph's `getSchema` produces equals the SDL blocks of this spec, compared after parsing and sorting, for the fields at or below the current milestone; no field outside this spec exists.
2. [M1] Through `subgraph.relationalDb`, every resolver reads only tables listed in [03](03-domain-model.md#index-tables), plus `agent_calls` for `agents.lastUsedAt`; a query against any other table fails the api tests. The other reads are the ones listed under [Reads outside the index tables](#reads-outside-the-index-tables).
3. [M1] `createAccount`, `createWorkspace`, `createProject`, `setProjectKey`, `deleteWorkspaceDocument` and `setHandle` refuse an unauthenticated caller with `UNAUTHENTICATED` and a caller below the role in the table with `FORBIDDEN`, and each error in their rows has an api test.
4. [M1] `createWorkspace` called twice with the same slug returns `SLUG_TAKEN` the second time; `createProject` with a key that differs only in case returns `DUPLICATE_KEY`.
5. [M1] `resolveRef` for an issue in a workspace the caller can't read returns `NOT_FOUND`, and `listIssues` for that workspace returns `NOT_FOUND`, never `FORBIDDEN`.
6. [M1] A mutation resolves after its change is readable and indexed: `listIssues` for the new project, sent right after `createProject` returns, answers an empty list and not `NOT_FOUND`. An issue created with `INIT_ISSUE` from Connect appears in `listIssues` within 2 seconds on the reference machine.
7. [M2] `listIssues(first: 10000)`, `issuesByIds` with 501 ids and `searchIssues` with 201 characters return `LIMIT_EXCEEDED` naming the argument and the limit; the 11th `listIssueIds` in a minute returns `RATE_LIMITED` with `retryAfter`.
8. [M2] Paging `listIssues` to the end while another client moves issues between groups returns every issue that stayed in the group once.
9. [M2] An `indexChanges` subscriber gets a batch for an issue change it can read and none for a change in a restricted project it can't read; a cursor older than 24 hours gets `reset: true`; a second `indexChanges` on one connection is refused.
10. [M2] With subscriptions blocked, polling `indexStatus` shows a new `cursor` within the polling interval of [06](06-views-and-navigation.md#live-refresh) after a change.
11. [M6] The notification mutations change only the caller's rows: ids of another member's notifications are skipped and the count excludes them.
12. [M8] On a replica, `createProject` returns `NOT_OWNER` with the owner's URL; on a Switchboard that holds the caller's account document and whose home is another Switchboard, `addMembership` returns `NOT_HOME`; where there is no account document it returns `ACCOUNT_NOT_FOUND`.
13. [M8] `setRole` refuses to demote the last owner (`LAST_OWNER`), lets only an owner create an owner, and adds an address that was in no roster with a profile and a unique handle.
14. [M8] `acceptInvite` with an expired, spent or revoked token returns the matching code and adds nobody; called twice by the same account it spends one use.
15. [M8] `membershipStatus` returns `REMOVED` for a removed member, `DELETED` for a deleted workspace within 30 days, and `UNKNOWN` for an id this Switchboard never owned.
16. [M8] A client whose version header is below the minimum gets `CLIENT_TOO_OLD` on every mutation and still receives query results.
17. [M1] `resolveRef` returns `ISSUE` for a current key, `MOVED` with the current key for a key the issue had before a move, and `DELETED` for a deleted issue's key, from the `issue_keys` rows, without reading a project document; for two issues with one number it returns the one with the earlier `assigned_at`.

## Later

- Generated API documentation from the schema ([17](17-engineering-conventions.md#later)).
- A public, versioned API for third-party clients; today the schema changes with each release and only our own clients call it.
- Persisted queries and per-workspace quotas on hosted Switchboards.
- Serving the index from the browser for a browser-only Connect ([06](06-views-and-navigation.md#later)).
