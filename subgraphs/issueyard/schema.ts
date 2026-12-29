/**
 * The types of the index subgraph, transcribed from the SDL of 18 "Schema"
 * and "Administrative mutations". `getSchema` registers the fields at or
 * below the milestone the schema test names (AC 18-1); the M5 and M6 entries
 * live in cycles.ts, initiatives.ts, inbox.ts and widgets.ts.
 * The enums shared with the document models are the models' own descriptors,
 * so both declare the same members (18 "How the subgraph is built").
 */
import { hostScalars, ph } from "document-model";
import {
  ActorKind,
  AgentAccess,
  GitHubAuthKind,
  InitiativeStatus,
  GitHubIssueState,
  PlanStatus,
  Priority,
  RelationKind,
  ReviewStatus,
  Role,
  StatusCategory,
  IssueSource,
  calendarDate,
} from "../../document-models/shared/types.js";

export {
  ActorKind,
  AgentAccess,
  InitiativeStatus,
  GitHubIssueState,
  PlanStatus,
  Priority,
  RelationKind,
  ReviewStatus,
  Role,
  StatusCategory,
  IssueSource,
};

const required = { required: true } as const;
const list = <T extends Parameters<typeof ph.list>[0]>(item: T) =>
  ph.list(item, required);

// ---- Issue lists (06) ----

export const GroupField = ph.enum("GroupField", {
  values: [
    "NONE",
    "STATUS",
    "PROJECT",
    "ASSIGNEE",
    "AGENT",
    "PRIORITY",
    "CYCLE",
    "INITIATIVE",
  ],
});
export const OrderField = ph.enum("OrderField", {
  values: [
    "MANUAL",
    "KEY",
    "TITLE",
    "STATUS",
    "PRIORITY",
    "ASSIGNEE",
    "ESTIMATE",
    "START_DATE",
    "DUE_DATE",
    "CREATED",
    "UPDATED",
  ],
});
export const OrderDirection = ph.enum("OrderDirection", {
  values: ["ASC", "DESC"],
});
export const SubIssueRows = ph.enum("SubIssueRows", {
  values: ["ALL", "TOP_LEVEL"],
});
export const DateWindowField = ph.enum("DateWindowField", {
  values: ["DUE", "START", "SPAN"],
});

export const Ordering = ph.input("Ordering", {
  fields: {
    field: ph.ref(OrderField, required),
    direction: ph.ref(OrderDirection, required),
  },
});
export const DateWindow = ph.input("DateWindow", {
  fields: {
    field: ph.ref(DateWindowField, required),
    from: calendarDate(required),
    to: calendarDate(required),
  },
});

export const IssueQuery = ph.input("IssueQuery", {
  fields: {
    workspaceId: ph.PHID(required),
    projectId: ph.PHID(),
    filters: ph.list(hostScalars.JSONObject(required), {
      required: true,
      defaultValue: [],
    }),
    search: ph.String(),
    includeArchived: ph.Boolean({ required: true, defaultValue: false }),
    group: ph.ref(GroupField, { required: true, defaultValue: "NONE" }),
    subGroup: ph.ref(GroupField, { required: true, defaultValue: "NONE" }),
    ordering: ph.ref(Ordering, required),
    subIssues: ph.ref(SubIssueRows, { required: true, defaultValue: "ALL" }),
    dateWindow: ph.ref(DateWindow),
    today: calendarDate(required),
    timeZone: ph.String(required),
  },
});

export const RowAssignee = ph.object("RowAssignee", {
  fields: { address: ph.EthereumAddress(), githubLogin: ph.String() },
});
export const IssueRef = ph.object("IssueRef", {
  fields: {
    id: ph.PHID(required),
    key: ph.String(),
    title: ph.String(required),
  },
});

export const IssueRow = ph.object("IssueRow", {
  fields: {
    id: ph.PHID(required),
    projectId: ph.PHID(required),
    number: ph.Int(),
    key: ph.String(),
    title: ph.String(required),
    statusId: ph.OID(required),
    statusCategory: ph.ref(StatusCategory, required),
    priority: ph.ref(Priority, required),
    sortKey: ph.String(required),
    assignees: list(ph.ref(RowAssignee, required)),
    agentId: ph.OID(),
    /** When the agent last reported; it reads as none 30 minutes after. */
    agentUpdatedAt: ph.DateTime(),
    labelIds: list(ph.OID(required)),
    estimate: ph.Float(),
    startDate: calendarDate(),
    dueDate: calendarDate(),
    cycleId: ph.OID(),
    initiativeId: ph.PHID(),
    parentId: ph.PHID(),
    parentChain: list(ph.ref(IssueRef, required)),
    childCount: ph.Int(required),
    childDoneCount: ph.Int(required),
    relationCount: ph.Int(required),
    blocked: ph.Boolean(required),
    source: ph.ref(IssueSource, required),
    githubRepo: ph.String(),
    githubNumber: ph.Int(),
    githubState: ph.ref(GitHubIssueState),
    hasConflict: ph.Boolean(required),
    prStates: list(ph.String(required)),
    planCount: ph.Int(required),
    readyPlanCount: ph.Int(required),
    openPlanCommentCount: ph.Int(required),
    commentCount: ph.Int(required),
    createdAt: ph.DateTime(required),
    createdBy: ph.EthereumAddress(),
    createdByKind: ph.ref(ActorKind, required),
    updatedAt: ph.DateTime(required),
    statusEnteredAt: ph.DateTime(),
    archivedAt: ph.DateTime(),
    headOperationIndex: ph.Int(required),
  },
});

export const IssuePage = ph.object("IssuePage", {
  fields: {
    rows: list(ph.ref(IssueRow, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
  },
});

export const IssueGroup = ph.object("IssueGroup", {
  fields: {
    key: ph.String(required),
    subKey: ph.String(),
    count: ph.Int(required),
    estimateSum: ph.Float(),
    firstPage: ph.ref(IssuePage),
  },
});

export const SnippetSource = ph.enum("SnippetSource", {
  values: ["DESCRIPTION", "COMMENT"],
});
export const SearchHit = ph.object("SearchHit", {
  fields: {
    row: ph.ref(IssueRow, required),
    rank: ph.Float(required),
    titleMarked: ph.String(),
    snippet: ph.String(),
    snippetSource: ph.ref(SnippetSource),
  },
});

export const RefKind = ph.enum("RefKind", {
  values: ["ISSUE", "PLAN", "MOVED", "DELETED", "NOT_FOUND"],
});
export const RefResult = ph.object("RefResult", {
  fields: {
    kind: ph.ref(RefKind, required),
    issueId: ph.PHID(),
    planId: ph.PHID(),
    projectId: ph.PHID(),
    key: ph.String(),
  },
});

export const IdCount = ph.object("IdCount", {
  fields: { id: ph.OID(required), count: ph.Int(required) },
});
export const IssueCounts = ph.object("IssueCounts", {
  fields: {
    byStatus: list(ph.ref(IdCount, required)),
    byLabel: list(ph.ref(IdCount, required)),
  },
});

export const IndexState = ph.enum("IndexState", {
  values: ["BUILDING", "READY", "ERROR"],
});
export const IndexStatus = ph.object("IndexStatus", {
  fields: {
    state: ph.ref(IndexState, required),
    indexed: ph.Int(required),
    total: ph.Int(required),
    cursor: ph.String(required),
    error: ph.String(),
  },
});

// ---- One issue (05) ----

export const RelationRow = ph.object("RelationRow", {
  fields: {
    id: ph.OID(required),
    kind: ph.ref(RelationKind, required),
    source: ph.ref(IssueRef, required),
    target: ph.ref(IssueRef, required),
    sourceStatusCategory: ph.ref(StatusCategory, required),
    targetStatusCategory: ph.ref(StatusCategory, required),
  },
});

// ---- Accounts and the server (02, 04, 15) ----

export const Membership = ph.object("Membership", {
  fields: {
    id: ph.OID(required),
    workspaceId: ph.PHID(required),
    driveId: ph.PHID(required),
    ownerUrl: ph.URL(required),
    slug: ph.String(required),
    name: ph.String(required),
    joinedAt: ph.DateTime(required),
    leftAt: ph.DateTime(),
  },
});
export const Device = ph.object("Device", {
  fields: {
    id: ph.OID(required),
    label: ph.String(required),
    switchboardKey: ph.String(required),
    registeredAt: ph.DateTime(required),
    lastSeenAt: ph.DateTime(),
    revokedAt: ph.DateTime(),
  },
});
export const AccountInfo = ph.object("AccountInfo", {
  fields: {
    address: ph.EthereumAddress(required),
    displayName: ph.String(),
    homeUrl: ph.URL(required),
    driveId: ph.PHID(required),
    documentId: ph.PHID(required),
    memberships: list(ph.ref(Membership, required)),
    devices: list(ph.ref(Device, required)),
    createdAt: ph.DateTime(required),
  },
});

export const ServerInfo = ph.object("ServerInfo", {
  fields: {
    version: ph.String(required),
    minimumClientVersion: ph.String(required),
    appKey: ph.String(required),
    trustedTeamMode: ph.Boolean(required),
    primaryDriveScope: ph.Boolean(required),
    /** The desktop app's window serves this Switchboard and takes `issueyard://open` links. */
    desktopApp: ph.Boolean(required),
  },
});

export const ChangeKind = ph.enum("ChangeKind", {
  values: ["ISSUE", "PROJECT", "PLAN", "CYCLE", "INITIATIVE", "MEMBER"],
});
export const Change = ph.object("Change", {
  fields: {
    kind: ph.ref(ChangeKind, required),
    id: ph.String(required),
    projectId: ph.PHID(),
  },
});
export const ChangeBatch = ph.object("ChangeBatch", {
  fields: {
    cursor: ph.String(required),
    changes: list(ph.ref(Change, required)),
    reset: ph.Boolean(required),
  },
});

// ---- Administrative mutations ----

export const CreateWorkspaceInput = ph.input("CreateWorkspaceInput", {
  fields: {
    name: ph.String(required),
    slug: ph.String(required),
    requestId: ph.String(),
  },
});
export const CreateWorkspaceResult = ph.object("CreateWorkspaceResult", {
  fields: {
    workspaceId: ph.PHID(required),
    driveId: ph.PHID(required),
    slug: ph.String(required),
  },
});
export const CreateProjectInput = ph.input("CreateProjectInput", {
  fields: {
    workspaceId: ph.PHID(required),
    key: ph.String(required),
    name: ph.String(required),
    restricted: ph.Boolean({ required: true, defaultValue: false }),
    icon: ph.String(),
    color: ph.String(),
  },
});
export const CreateProjectResult = ph.object("CreateProjectResult", {
  fields: {
    projectId: ph.PHID(required),
    driveId: ph.PHID(required),
    key: ph.String(required),
  },
});

// ---- Plans and agents (M4). Resolvers register these in getSchema. ----

export const PlanRow = ph.object("PlanRow", {
  fields: {
    id: ph.PHID(required),
    issueId: ph.PHID(required),
    number: ph.Int(),
    title: ph.String(required),
    reviewStatus: ph.ref(ReviewStatus, required),
    status: ph.ref(PlanStatus, required),
    revision: ph.Int(required),
    openCommentCount: ph.Int(required),
    updatedAt: ph.DateTime(required),
    attachmentIds: list(ph.OID(required)),
  },
});

export const ActorRef = ph.object("ActorRef", {
  fields: {
    kind: ph.ref(ActorKind, required),
    address: ph.EthereumAddress(),
    agentId: ph.OID(),
    label: ph.String(),
  },
});

export const PlanRevision = ph.object("PlanRevision", {
  fields: {
    revision: ph.Int(required),
    revisionId: ph.OID(required),
    title: ph.String(required),
    body: ph.String(),
    charsAdded: ph.Int(required),
    charsRemoved: ph.Int(required),
    actor: ph.ref(ActorRef, required),
    at: ph.DateTime(required),
    operationId: ph.String(required),
    restoredFrom: ph.Int(),
  },
});

export const PlanRevisionPage = ph.object("PlanRevisionPage", {
  fields: {
    rows: list(ph.ref(PlanRevision, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
  },
});

export const ActivityFamily = ph.enum("ActivityFamily", {
  values: [
    "CREATED",
    "COMMENT",
    "STATUS",
    "FIELDS",
    "PEOPLE",
    "LABELS",
    "RELATIONS",
    "LINKS",
    "ATTACHMENTS",
    "GITHUB",
    "PLAN",
    "ARCHIVE",
    "MOVE",
  ],
});

export const ActivityRow = ph.object("ActivityRow", {
  fields: {
    id: ph.ID(required),
    issueId: ph.PHID(required),
    issueKey: ph.String(),
    issueTitle: ph.String(required),
    planId: ph.PHID(),
    planNumber: ph.Int(),
    operationId: ph.String(required),
    type: ph.String(required),
    family: ph.ref(ActivityFamily, required),
    actor: ph.ref(ActorRef, required),
    agentCallId: ph.ID(),
    at: ph.DateTime(required),
    summary: hostScalars.JSONObject(required),
  },
});

export const ActivityPage = ph.object("ActivityPage", {
  fields: {
    rows: list(ph.ref(ActivityRow, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
  },
});

export const AgentInfo = ph.object("AgentInfo", {
  fields: {
    id: ph.OID(required),
    label: ph.String(required),
    appKey: ph.String(required),
    onBehalfOf: ph.EthereumAddress(required),
    access: ph.ref(AgentAccess, required),
    revokedAt: ph.DateTime(),
    lastUsedAt: ph.DateTime(),
  },
});

export const AgentGrantInput = ph.input("AgentGrantInput", {
  fields: {
    workspaceId: ph.PHID(required),
    access: ph.ref(AgentAccess, required),
    mayPostToGitHub: ph.Boolean(required),
    defaultProjectId: ph.PHID(),
    projectIds: ph.list(ph.PHID(required)),
  },
});

export const ApproveAgentInput = ph.input("ApproveAgentInput", {
  fields: {
    pairingId: ph.ID(required),
    fingerprint: ph.String(required),
    grants: ph.list(ph.ref(AgentGrantInput, required)),
  },
});

// ---- GitHub (08, M3) ----

export const RepoConflictCount = ph.object("RepoConflictCount", {
  fields: {
    projectId: ph.PHID(required),
    githubRepo: ph.String(required),
    linked: ph.Int(required),
    conflicts: ph.Int(required),
  },
});

export const AddGitHubConnectionInput = ph.input("AddGitHubConnectionInput", {
  fields: {
    workspaceId: ph.PHID(required),
    id: ph.OID(required),
    grantId: ph.ID(required),
  },
});

export const GitHubConnectionInfo = ph.object("GitHubConnectionInfo", {
  fields: {
    id: ph.OID(required),
    host: ph.String(required),
    kind: ph.ref(GitHubAuthKind, required),
    accountLogin: ph.String(required),
    ownerAddress: ph.EthereumAddress(required),
    createdAt: ph.DateTime(required),
  },
});

// ---- Cycles and issues (09, M5) ----

export const CycleGroup = ph.enum("CycleGroup", {
  description:
    "PLANNED: active and upcoming, oldest first. COMPLETED: newest first.",
  values: ["PLANNED", "COMPLETED"],
});
export const CycleState = ph.enum("CycleState", {
  values: ["UPCOMING", "ACTIVE", "COMPLETED"],
});

export const Progress = ph.object("Progress", {
  fields: {
    total: ph.Int(required),
    completed: ph.Int(required),
    canceled: ph.Int(required),
    started: ph.Int(required),
    totalPoints: ph.Float(required),
    completedPoints: ph.Float(required),
    canceledPoints: ph.Float(required),
    startedPoints: ph.Float(required),
    unestimated: ph.Int(required),
  },
});

export const CycleRow = ph.object("CycleRow", {
  fields: {
    id: ph.OID(required),
    projectId: ph.PHID(required),
    name: ph.String(required),
    startDate: calendarDate(required),
    endDate: calendarDate(required),
    completedAt: ph.DateTime(),
    state: ph.ref(CycleState, required),
    progress: ph.ref(Progress, required),
    unfinished: ph.Int(required),
  },
});
export const CyclePage = ph.object("CyclePage", {
  fields: {
    rows: list(ph.ref(CycleRow, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
    totalCount: ph.Int(required),
  },
});

export const ScopeNumbers = ph.object("ScopeNumbers", {
  fields: {
    scope: ph.Float(required),
    started: ph.Float(required),
    completed: ph.Float(required),
    canceled: ph.Float(required),
    addedAfterStart: ph.Float(required),
    removed: ph.Float(required),
    carriedOverIn: ph.Float(required),
    leftUnfinished: ph.Float({
      description: "Completed cycles only.",
    }),
  },
});
export const CycleDetail = ph.object("CycleDetail", {
  fields: {
    cycle: ph.ref(CycleRow, required),
    count: ph.ref(ScopeNumbers, required),
    points: ph.ref(ScopeNumbers, required),
  },
});
export const AssigneeProgress = ph.object("AssigneeProgress", {
  description: "assignee null = Unassigned.",
  fields: {
    assignee: ph.ref(RowAssignee),
    total: ph.Int(required),
    completed: ph.Int(required),
    points: ph.Float(required),
    completedPoints: ph.Float(required),
  },
});

export const CycleStretch = ph.object("CycleStretch", {
  fields: {
    cycleId: ph.OID(required),
    enteredAt: ph.DateTime(required),
    leftAt: ph.DateTime(),
  },
});
export const IssueCycles = ph.object("IssueCycles", {
  description: "cycleIds and carriedOver follow 09 Carry-over history.",
  fields: {
    stretches: list(ph.ref(CycleStretch, required)),
    cycleIds: list(ph.OID(required)),
    carriedOver: ph.Int(required),
  },
});
export const StatusStretch = ph.object("StatusStretch", {
  fields: {
    statusId: ph.OID(required),
    category: ph.ref(StatusCategory, required),
    enteredAt: ph.DateTime(required),
    leftAt: ph.DateTime(),
  },
});

// ---- Burn-up and widgets (09, 11) ----

export const Measure = ph.enum("Measure", { values: ["COUNT", "POINTS"] });
export const BurnupSourceKind = ph.enum("BurnupSourceKind", {
  values: ["CYCLE", "ACTIVE_CYCLE", "INITIATIVE", "ALL"],
});
export const BurnupSource = ph.input("BurnupSource", {
  description: "The id that kind names is required.",
  fields: {
    kind: ph.ref(BurnupSourceKind, required),
    cycleId: ph.OID(),
    initiativeId: ph.PHID(),
  },
});
export const NoForecastReason = ph.enum("NoForecastReason", {
  values: ["NO_COMPLETIONS", "NOTHING_LEFT"],
});
export const BurnupDay = ph.object("BurnupDay", {
  fields: {
    date: calendarDate(required),
    scope: ph.Float(required),
    started: ph.Float(required),
    completed: ph.Float(required),
  },
});
export const BurnupForecast = ph.object("BurnupForecast", {
  fields: {
    velocity: ph.Float(required),
    growth: ph.Float(required),
    projected: calendarDate(required),
    optimistic: calendarDate(required),
    pessimistic: calendarDate(required),
  },
});
export const Burnup = ph.object("Burnup", {
  fields: {
    measure: ph.ref(Measure, {
      required: true,
      description: "COUNT when POINTS was asked and estimates are off.",
    }),
    days: list(ph.ref(BurnupDay, required)),
    unestimated: ph.Int(required),
    endDate: calendarDate(),
    forecast: ph.ref(BurnupForecast),
    noForecast: ph.ref(NoForecastReason),
  },
});

export const WidgetQuery = ph.input("WidgetQuery", {
  fields: {
    workspaceId: ph.PHID(required),
    projectId: ph.PHID({ description: "null = workspace dashboard." }),
    filters: hostScalars.JSONObject(),
    today: calendarDate(required),
    timeZone: ph.String(required),
  },
});
export const MeasuredValue = ph.object("MeasuredValue", {
  fields: { value: ph.Float(required), measure: ph.ref(Measure, required) },
});
export const BreakdownBy = ph.enum("BreakdownBy", {
  values: ["STATUS", "PRIORITY", "ASSIGNEE", "LABEL", "PROJECT"],
});
export const BreakdownBar = ph.object("BreakdownBar", {
  fields: {
    key: ph.String(required),
    label: ph.String(required),
    color: ph.String(),
    value: ph.Float(required),
  },
});
export const ThroughputWeek = ph.object("ThroughputWeek", {
  fields: {
    weekStart: calendarDate(required),
    created: ph.Int(required),
    completed: ph.Int(required),
  },
});
export const ThroughputDay = ph.object("ThroughputDay", {
  fields: {
    day: calendarDate(required),
    created: ph.Int(required),
    completed: ph.Int(required),
  },
});
export const PulseUnit = ph.enum("PulseUnit", {
  values: ["HOUR", "DAY", "WEEK"],
});
export const PulseWho = ph.enum("PulseWho", {
  values: ["EVERYONE", "ME"],
});
export const PulseColumn = ph.object("PulseColumn", {
  fields: { start: ph.DateTime(required), cells: list(ph.Int(required)) },
});

// ---- Initiatives (09, M5) ----

export const Health = ph.enum("Health", {
  values: ["ON_TRACK", "AT_RISK", "OFF_TRACK"],
});
export const NoHealthReason = ph.enum("NoHealthReason", {
  description: "STATUS: completed or canceled initiatives show none.",
  values: ["NO_TARGET_DATE", "NO_OPEN_WORK", "STATUS"],
});
export const InitiativeSort = ph.enum("InitiativeSort", {
  values: ["PRIORITY", "TARGET", "PROGRESS", "HEALTH", "TITLE", "OWNER"],
});
export const InitiativeRow = ph.object("InitiativeRow", {
  fields: {
    id: ph.PHID(required),
    title: ph.String(required),
    status: ph.ref(InitiativeStatus, required),
    ownerAddress: ph.EthereumAddress(),
    priority: ph.ref(Priority, required),
    startDate: calendarDate(),
    targetDate: calendarDate(),
    createdAt: ph.DateTime(required),
    projectIds: ph.list(ph.PHID(required), {
      required: true,
      description: "Readable projects only.",
    }),
    progress: ph.ref(Progress, required),
    health: ph.ref(Health),
    noHealth: ph.ref(NoHealthReason),
    elapsed: ph.Float({
      description: "Share of the time frame that has passed, 0..1.",
    }),
  },
});
export const InitiativeStatusCount = ph.object("InitiativeStatusCount", {
  fields: {
    status: ph.ref(InitiativeStatus, required),
    count: ph.Int(required),
  },
});
export const InitiativePage = ph.object("InitiativePage", {
  fields: {
    rows: list(ph.ref(InitiativeRow, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
    statusCounts: list(ph.ref(InitiativeStatusCount, required)),
  },
});
export const ProjectProgress = ph.object("ProjectProgress", {
  fields: {
    projectId: ph.PHID(required),
    progress: ph.ref(Progress, required),
  },
});
export const InitiativeDetail = ph.object("InitiativeDetail", {
  fields: {
    initiative: ph.ref(InitiativeRow, required),
    byProject: list(ph.ref(ProjectProgress, required)),
  },
});

// ---- Inbox (11, M6) ----

export const NotificationType = ph.enum("NotificationType", {
  description: "The type names of 11, in upper case.",
  values: [
    "ASSIGNED",
    "MENTIONED",
    "COMMENTED",
    "STATUS_CHANGED",
    "REACTED",
    "PLAN_READY",
    "PLAN_COMMENTED",
    "AGENT_STARTED",
    "GITHUB_CONFLICT",
    "SYNC_ERROR",
    "EDIT_NOT_APPLIED",
    "FORGED_OPERATION",
    "SYNC_STUCK",
  ],
});
export const InboxFilter = ph.input("InboxFilter", {
  fields: {
    types: ph.list(ph.ref(NotificationType, required)),
    projectIds: ph.list(ph.PHID(required)),
    includeRead: ph.Boolean({ required: true, defaultValue: true }),
    includeSnoozed: ph.Boolean({ required: true, defaultValue: false }),
  },
});
export const InboxItem = ph.object("InboxItem", {
  fields: {
    id: ph.ID(required),
    type: ph.ref(NotificationType, required),
    createdAt: ph.DateTime(required),
    readAt: ph.DateTime(),
    snoozedUntil: ph.DateTime(),
    projectId: ph.PHID(),
    projectKey: ph.String(),
    issueId: ph.PHID(),
    issueKey: ph.String(),
    issueTitle: ph.String(),
    issueStatusId: ph.OID(),
    issueArchived: ph.Boolean(required),
    planId: ph.PHID(),
    planNumber: ph.Int(),
    commentId: ph.OID(),
    actor: ph.ref(ActorRef, required),
    payload: hostScalars.JSONObject(required),
    excerpt: ph.String({
      description: "From activity.summary, joined on the operation id.",
    }),
  },
});
export const InboxPage = ph.object("InboxPage", {
  fields: {
    rows: list(ph.ref(InboxItem, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
  },
});
export const InboxCount = ph.object("InboxCount", {
  fields: { unread: ph.Int(required), newestCreatedAt: ph.DateTime() },
});
/** "Notifications are paused" for admins (11 "How the notifier works"). */
export const NotifierStatus = ph.object("NotifierStatus", {
  fields: {
    paused: ph.Boolean(required),
    count: ph.Int(required),
    error: ph.String(),
    at: ph.DateTime(),
  },
});
export const NotificationBulkKind = ph.enum("NotificationBulkKind", {
  values: ["READ", "COMPLETED_ISSUES"],
});

// ---- Sharing and the hosted release (02, 04, M8) ----

export const MembershipInput = ph.input("MembershipInput", {
  fields: {
    workspaceId: ph.PHID(required),
    driveId: ph.PHID(required),
    ownerUrl: ph.URL(required),
    slug: ph.String(required),
    name: ph.String(required),
  },
});
export const AccountImport = ph.input("AccountImport", {
  description: "From the account's previous home.",
  fields: {
    preferences: hostScalars.JSONObject(),
    memberships: ph.list(ph.ref(MembershipInput, required)),
  },
});
export const DeviceInput = ph.input("DeviceInput", {
  description: "label 1-60 characters.",
  fields: {
    id: ph.OID(required),
    label: ph.String(required),
    switchboardKey: ph.String(required),
    clientVersion: ph.String(required),
  },
});

export const MovePhase = ph.enum("MovePhase", {
  values: ["PREPARE", "FREEZE", "FINALIZE", "CANCEL"],
});
export const SwitchboardRef = ph.object("SwitchboardRef", {
  fields: {
    address: ph.EthereumAddress(),
    appKey: ph.String(required),
    url: ph.URL(),
  },
});
export const MoveStatus = ph.object("MoveStatus", {
  fields: {
    phase: ph.ref(MovePhase, required),
    switchboard: ph.ref(SwitchboardRef),
    pendingOperations: ph.Int(required),
    error: ph.String(),
  },
});

export const SetRoleInput = ph.input("SetRoleInput", {
  fields: {
    workspaceId: ph.PHID(required),
    address: ph.EthereumAddress(required),
    role: ph.ref(Role, required),
    projectIds: ph.list(ph.PHID(required), {
      description:
        "Restricted projects the member may read; null leaves them as they are.",
    }),
  },
});
export const CreateInviteInput = ph.input("CreateInviteInput", {
  description: "1-30 days, 1-100 uses.",
  fields: {
    workspaceId: ph.PHID(required),
    role: ph.ref(Role, required),
    projectIds: ph.list(ph.PHID(required)),
    expiresInDays: ph.Int({ required: true, defaultValue: 7 }),
    maxUses: ph.Int({ required: true, defaultValue: 1 }),
  },
});

export const OwnerMembership = ph.object("OwnerMembership", {
  fields: {
    workspaceId: ph.PHID(required),
    driveId: ph.PHID(required),
    slug: ph.String(required),
    name: ph.String(required),
    role: ph.ref(Role, required),
    joinedAt: ph.DateTime(required),
    restrictedDriveIds: ph.list(ph.PHID(required), {
      required: true,
      description:
        "Drives of the restricted projects whose roster holds the caller.",
    }),
  },
});
export const MembershipState = ph.enum("MembershipState", {
  values: ["MEMBER", "REMOVED", "DELETED", "UNKNOWN"],
});
export const MembershipStatus = ph.object("MembershipStatus", {
  fields: {
    state: ph.ref(MembershipState, required),
    slug: ph.String(),
    name: ph.String(),
  },
});
export const OwnerDevice = ph.object("OwnerDevice", {
  fields: {
    switchboardKey: ph.String(required),
    label: ph.String(required),
    clientVersion: ph.String(),
    registeredAt: ph.DateTime(required),
    revokedAt: ph.DateTime(),
  },
});

export const BlockingDevice = ph.object("BlockingDevice", {
  fields: {
    switchboardKey: ph.String(required),
    label: ph.String(required),
    accountAddress: ph.EthereumAddress(required),
    clientVersion: ph.String(),
  },
});

export const PendingUpgrade = ph.object("PendingUpgrade", {
  fields: {
    documentType: ph.String(required),
    toVersion: ph.Int(required),
    release: ph.String(required),
    documents: ph.Int(required),
    failed: ph.Int(required),
    blockingDevices: ph.list(ph.ref(BlockingDevice, required), required),
  },
});

export const ForcedUpgrade = ph.object("ForcedUpgrade", {
  fields: {
    upgraded: ph.Int(required),
    failed: ph.Int(required),
  },
});

export const InviteState = ph.enum("InviteState", {
  values: ["VALID", "EXPIRED", "SPENT", "REVOKED"],
});
export const Invite = ph.object("Invite", {
  fields: {
    id: ph.ID(required),
    role: ph.ref(Role, required),
    projectIds: list(ph.PHID(required)),
    expiresAt: ph.DateTime(required),
    maxUses: ph.Int(required),
    uses: ph.Int(required),
    createdBy: ph.EthereumAddress(required),
    createdAt: ph.DateTime(required),
    revokedAt: ph.DateTime(),
    state: ph.ref(InviteState, required),
    url: ph.String({
      description:
        "Only in the result of createInvite; the token is not stored.",
    }),
  },
});
export const InvitePreview = ph.object("InvitePreview", {
  fields: {
    state: ph.ref(InviteState, required),
    workspaceName: ph.String(),
    workspaceIcon: ph.String(),
    workspaceColor: ph.String(),
    role: ph.ref(Role),
    inviterName: ph.String(),
  },
});
