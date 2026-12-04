/**
 * The types of the index subgraph, transcribed from the SDL of 18 "Schema"
 * and "Administrative mutations". M1, M2 and M3 fields are registered in
 * `getSchema`. The M4 types below stay unregistered until the Plans and
 * Agents lanes add their resolvers: AC 18-1 compares `getSchema` with the
 * fields at or below the milestone the schema test names.
 * The enums shared with the document models are the models' own descriptors,
 * so both declare the same members (18 "How the subgraph is built").
 */
import { hostScalars, ph } from "document-model";
import {
  ActorKind,
  AgentAccess,
  GitHubAuthKind,
  IssueState,
  PlanStatus,
  Priority,
  RelationKind,
  ReviewStatus,
  StatusCategory,
  TicketSource,
  calendarDate,
} from "../../document-models/shared/types.js";

export {
  ActorKind,
  AgentAccess,
  IssueState,
  PlanStatus,
  Priority,
  RelationKind,
  ReviewStatus,
  StatusCategory,
  TicketSource,
};

const required = { required: true } as const;
const list = <T extends Parameters<typeof ph.list>[0]>(item: T) =>
  ph.list(item, required);

// ---- Ticket lists (06) ----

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
export const SubTicketRows = ph.enum("SubTicketRows", {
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

export const TicketQuery = ph.input("TicketQuery", {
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
    subTickets: ph.ref(SubTicketRows, { required: true, defaultValue: "ALL" }),
    dateWindow: ph.ref(DateWindow),
    today: calendarDate(required),
    timeZone: ph.String(required),
  },
});

export const RowAssignee = ph.object("RowAssignee", {
  fields: { address: ph.EthereumAddress(), githubLogin: ph.String() },
});
export const TicketRef = ph.object("TicketRef", {
  fields: {
    id: ph.PHID(required),
    key: ph.String(),
    title: ph.String(required),
  },
});

export const TicketRow = ph.object("TicketRow", {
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
    labelIds: list(ph.OID(required)),
    estimate: ph.Float(),
    startDate: calendarDate(),
    dueDate: calendarDate(),
    cycleId: ph.OID(),
    initiativeId: ph.PHID(),
    parentId: ph.PHID(),
    parentChain: list(ph.ref(TicketRef, required)),
    childCount: ph.Int(required),
    childDoneCount: ph.Int(required),
    relationCount: ph.Int(required),
    blocked: ph.Boolean(required),
    source: ph.ref(TicketSource, required),
    githubRepo: ph.String(),
    githubNumber: ph.Int(),
    githubState: ph.ref(IssueState),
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

export const TicketPage = ph.object("TicketPage", {
  fields: {
    rows: list(ph.ref(TicketRow, required)),
    endCursor: ph.String(),
    hasMore: ph.Boolean(required),
  },
});

export const TicketGroup = ph.object("TicketGroup", {
  fields: {
    key: ph.String(required),
    subKey: ph.String(),
    count: ph.Int(required),
    estimateSum: ph.Float(),
    firstPage: ph.ref(TicketPage),
  },
});

export const SnippetSource = ph.enum("SnippetSource", {
  values: ["DESCRIPTION", "COMMENT"],
});
export const SearchHit = ph.object("SearchHit", {
  fields: {
    row: ph.ref(TicketRow, required),
    rank: ph.Float(required),
    titleMarked: ph.String(),
    snippet: ph.String(),
    snippetSource: ph.ref(SnippetSource),
  },
});

export const RefKind = ph.enum("RefKind", {
  values: ["TICKET", "PLAN", "MOVED", "DELETED", "NOT_FOUND"],
});
export const RefResult = ph.object("RefResult", {
  fields: {
    kind: ph.ref(RefKind, required),
    ticketId: ph.PHID(),
    planId: ph.PHID(),
    projectId: ph.PHID(),
    key: ph.String(),
  },
});

export const IdCount = ph.object("IdCount", {
  fields: { id: ph.OID(required), count: ph.Int(required) },
});
export const TicketCounts = ph.object("TicketCounts", {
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

// ---- One ticket (05) ----

export const RelationRow = ph.object("RelationRow", {
  fields: {
    id: ph.OID(required),
    kind: ph.ref(RelationKind, required),
    source: ph.ref(TicketRef, required),
    target: ph.ref(TicketRef, required),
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
  },
});

export const ChangeKind = ph.enum("ChangeKind", {
  values: ["TICKET", "PROJECT", "PLAN", "CYCLE", "INITIATIVE", "MEMBER"],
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
  fields: { name: ph.String(required), slug: ph.String(required) },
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
    ticketId: ph.PHID(required),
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
    ticketId: ph.PHID(required),
    ticketKey: ph.String(),
    ticketTitle: ph.String(required),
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

export const ApproveAgentInput = ph.input("ApproveAgentInput", {
  fields: {
    workspaceId: ph.PHID(required),
    pairingId: ph.ID(required),
    fingerprint: ph.String(required),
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
