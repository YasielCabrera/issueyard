// The one client of the index subgraph (18). Lists, counts, search, refs,
// the change feed and the account and admin mutations all go through it.
// Every GraphQL operation it sends is in INDEX_OPERATIONS, which
// tests/ui/index-api.test.ts validates against the SDL that
// subgraphs/issueyard/schema.ts produces, so a field renamed in the
// contract fails a test. Tests render screens against the fake in
// ui/screens/testing/fake-index-api.ts.
import { clientVersionHeaders, updateRequiredFor } from "./client-gate.js";

export type StatusCategory =
  | "BACKLOG"
  | "UNSTARTED"
  | "STARTED"
  | "COMPLETED"
  | "CANCELED";
export type RelationKind = "BLOCKS" | "RELATES" | "DUPLICATES";
export type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";

export type Membership = {
  id: string;
  workspaceId: string;
  driveId: string;
  ownerUrl: string;
  slug: string;
  name: string;
  joinedAt: string;
  leftAt: string | null;
};

export type AccountInfo = {
  address: string;
  /** The name the account chose (03 "Account"); null until it chooses one. */
  displayName: string | null;
  homeUrl: string;
  driveId: string;
  documentId: string;
  memberships: Membership[];
  createdAt: string;
};

/** A role as the index subgraph names it (18 `Role`). */
export type IndexRole = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";

export type MembershipInput = {
  workspaceId: string;
  driveId: string;
  ownerUrl: string;
  slug: string;
  name: string;
};
export type AccountImport = {
  preferences?: Record<string, unknown> | null;
  memberships?: MembershipInput[] | null;
};
export type DeviceInput = {
  id: string;
  label: string;
  switchboardKey: string;
  clientVersion: string;
};
export type OwnerMembership = {
  workspaceId: string;
  driveId: string;
  slug: string;
  name: string;
  role: IndexRole;
  joinedAt: string;
  restrictedDriveIds: string[];
};
export type MembershipStatus = {
  state: "MEMBER" | "REMOVED" | "DELETED" | "UNKNOWN";
  slug?: string | null;
  name?: string | null;
};
export type OwnerDevice = {
  switchboardKey: string;
  label: string;
  clientVersion?: string | null;
  registeredAt: string;
  revokedAt?: string | null;
};
/** A device that keeps a model upgrade waiting: it last reported an older client, or none. */
export type BlockingDevice = {
  switchboardKey: string;
  label: string;
  accountAddress: string;
  clientVersion?: string | null;
};
/** A model whose documents in the workspace wait for an upgrade (15 "Upgrades and version skew"). */
export type PendingUpgrade = {
  documentType: string;
  toVersion: number;
  /** The first release that reads `toVersion`. */
  release: string;
  documents: number;
  /** Of `documents`, those whose last upgrade on the owner failed. */
  failed: number;
  /** Empty when no device holds the upgrade. */
  blockingDevices: BlockingDevice[];
};
export type ForcedUpgrade = { upgraded: number; failed: number };
export type SetRoleInput = {
  workspaceId: string;
  address: string;
  role: IndexRole;
  /** Restricted projects the member may read; null leaves them as they are. */
  projectIds?: string[] | null;
};
export type CreateInviteInput = {
  workspaceId: string;
  role: IndexRole;
  projectIds?: string[] | null;
  /** 1-30 days; 7 when left out. */
  expiresInDays?: number;
  /** 1-100 uses; 1 when left out. */
  maxUses?: number;
};
export type InviteState = "VALID" | "EXPIRED" | "SPENT" | "REVOKED";
export type Invite = {
  id: string;
  role: IndexRole;
  projectIds: string[];
  expiresAt: string;
  maxUses: number;
  uses: number;
  createdBy: string;
  createdAt: string;
  revokedAt?: string | null;
  state: InviteState;
  /** Only in the result of `createInvite`. */
  url?: string | null;
};
export type InvitePreview = {
  state: InviteState;
  workspaceName?: string | null;
  workspaceIcon?: string | null;
  workspaceColor?: string | null;
  role?: IndexRole | null;
  inviterName?: string | null;
};
export type MovePhase = "PREPARE" | "FREEZE" | "FINALIZE" | "CANCEL";
export type MoveStatus = {
  phase: MovePhase;
  switchboard?: {
    address?: string | null;
    appKey: string;
    url?: string | null;
  } | null;
  pendingOperations: number;
  error?: string | null;
};

export type ServerInfo = {
  version: string;
  minimumClientVersion: string;
  appKey: string;
  trustedTeamMode: boolean;
  primaryDriveScope?: boolean;
};

export type CreateWorkspaceResult = {
  workspaceId: string;
  driveId: string;
  slug: string;
};
export type CreateProjectResult = {
  projectId: string;
  driveId: string;
  key: string;
};

export type GroupField =
  | "NONE"
  | "STATUS"
  | "PROJECT"
  | "ASSIGNEE"
  | "AGENT"
  | "PRIORITY"
  | "CYCLE"
  | "INITIATIVE";
export type OrderField =
  | "MANUAL"
  | "KEY"
  | "TITLE"
  | "STATUS"
  | "PRIORITY"
  | "ASSIGNEE"
  | "ESTIMATE"
  | "START_DATE"
  | "DUE_DATE"
  | "CREATED"
  | "UPDATED";

export type IssueQuery = {
  workspaceId: string;
  projectId?: string | null;
  filters: Record<string, unknown>[];
  search?: string | null;
  includeArchived: boolean;
  group: GroupField;
  subGroup: GroupField;
  ordering: { field: OrderField; direction: "ASC" | "DESC" };
  subIssues: "ALL" | "TOP_LEVEL";
  dateWindow?: {
    field: "DUE" | "START" | "SPAN";
    from: string;
    to: string;
  } | null;
  today: string;
  timeZone: string;
};

export type RowAssignee = {
  address?: string | null;
  githubLogin?: string | null;
};
export type IssueRef = { id: string; key?: string | null; title: string };

export type IssueRow = {
  id: string;
  projectId: string;
  number?: number | null;
  key?: string | null;
  title: string;
  statusId: string;
  statusCategory: StatusCategory;
  priority: Priority;
  sortKey: string;
  assignees: readonly RowAssignee[];
  agentId?: string | null;
  /** When the working agent last reported; null without one. */
  agentUpdatedAt?: string | null;
  labelIds: readonly string[];
  estimate?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  cycleId?: string | null;
  initiativeId?: string | null;
  parentId?: string | null;
  parentChain: readonly IssueRef[];
  childCount: number;
  childDoneCount: number;
  relationCount: number;
  blocked: boolean;
  source: "NATIVE" | "GITHUB";
  githubRepo?: string | null;
  githubNumber?: number | null;
  githubState?: "OPEN" | "CLOSED" | null;
  hasConflict: boolean;
  prStates: readonly string[];
  planCount: number;
  readyPlanCount: number;
  openPlanCommentCount: number;
  commentCount: number;
  createdAt: string;
  createdBy?: string | null;
  createdByKind: "HUMAN" | "AGENT" | "BOT" | "GITHUB";
  updatedAt: string;
  statusEnteredAt?: string | null;
  archivedAt?: string | null;
  headOperationIndex: number;
};

export type IssuePage = {
  rows: IssueRow[];
  endCursor?: string | null;
  hasMore: boolean;
};
export type IssueGroup = {
  key: string;
  subKey?: string | null;
  count: number;
  estimateSum?: number | null;
  firstPage?: IssuePage | null;
};
export type SearchHit = {
  row: IssueRow;
  rank: number;
  titleMarked?: string | null;
  snippet?: string | null;
  snippetSource?: "DESCRIPTION" | "COMMENT" | null;
};
export type IndexStatus = {
  state: "BUILDING" | "READY" | "ERROR";
  indexed: number;
  total: number;
  cursor: string;
  error?: string | null;
};
export type Change = {
  kind: "ISSUE" | "PROJECT" | "PLAN" | "CYCLE" | "INITIATIVE" | "MEMBER";
  id: string;
  projectId?: string | null;
};
export type ChangeBatch = { cursor: string; changes: Change[]; reset: boolean };

export type RelationRow = {
  id: string;
  kind: RelationKind;
  source: IssueRef;
  target: IssueRef;
  sourceStatusCategory: StatusCategory;
  targetStatusCategory: StatusCategory;
};

export type RefResult = {
  kind: "ISSUE" | "PLAN" | "MOVED" | "DELETED" | "NOT_FOUND";
  issueId?: string | null;
  planId?: string | null;
  projectId?: string | null;
  key?: string | null;
};

export type IssueCounts = {
  byStatus: { id: string; count: number }[];
  byLabel: { id: string; count: number }[];
};

export type ActorRef = {
  kind: "HUMAN" | "AGENT" | "BOT" | "GITHUB";
  address: string | null;
  agentId: string | null;
  label: string | null;
};

export type PlanRevision = {
  revision: number;
  revisionId: string;
  title: string;
  /** Only when asked for `withBody`. */
  body: string | null;
  charsAdded: number;
  charsRemoved: number;
  actor: ActorRef;
  at: string;
  operationId: string;
  restoredFrom: number | null;
};

export type ActivityRow = {
  id: string;
  issueId: string;
  planId: string | null;
  planNumber: number | null;
  operationId: string;
  /** `activity.type`, such as `plan_created`. */
  type: string;
  family: string;
  actor: ActorRef;
  at: string;
  summary: Record<string, unknown>;
};

export type Page<T> = { rows: T[]; endCursor: string | null; hasMore: boolean };

export interface IndexApi {
  account(): Promise<AccountInfo | null>;
  createAccount(input?: {
    import?: AccountImport | null;
  }): Promise<AccountInfo>;
  /** On the old home, after `createAccount` with `import` succeeded on the new one. */
  changeHome(input: { homeUrl: string }): Promise<AccountInfo>;
  addMembership(input: MembershipInput): Promise<AccountInfo>;
  removeMembership(input: {
    workspaceId: string;
    membershipId?: string;
    driveId?: string;
    ownerUrl?: string;
  }): Promise<AccountInfo>;
  /** On the home: the name teammates see, for the whole account. */
  setAccountName(input: { displayName: string }): Promise<AccountInfo>;
  registerDevice(input: DeviceInput): Promise<boolean>;
  revokeDevice(input: { switchboardKey: string }): Promise<boolean>;
  /** On the local Switchboard; `membershipId` is null for the account's home drive. */
  attachReplica(input: {
    expectedAppKey?: string;
    ownerUrl: string;
    driveId: string;
    membershipId?: string | null;
  }): Promise<boolean>;
  detachReplica(input: { driveId: string }): Promise<boolean>;
  /** Workspaces this Switchboard owns whose rosters hold the caller. */
  myMemberships(): Promise<OwnerMembership[]>;
  /** Answers a non-member too. */
  membershipStatus(input: {
    workspaceId: string;
    driveId?: string;
  }): Promise<MembershipStatus>;
  /** The caller's rows in this owner's devices table. */
  myDevices(): Promise<OwnerDevice[]>;
  setRole(input: SetRoleInput): Promise<IndexRole>;
  removeMember(input: {
    workspaceId: string;
    address: string;
  }): Promise<boolean>;
  leaveWorkspace(input: { workspaceId: string }): Promise<boolean>;
  setWorkspaceSlug(input: {
    workspaceId: string;
    slug: string;
  }): Promise<string>;
  deleteWorkspace(input: {
    workspaceId: string;
    confirmSlug: string;
  }): Promise<boolean>;
  moveWorkspace(input: {
    workspaceId: string;
    phase: MovePhase;
    peerUrl: string;
  }): Promise<MoveStatus>;
  createInvite(input: CreateInviteInput): Promise<Invite>;
  revokeInvite(input: { workspaceId: string; id: string }): Promise<boolean>;
  /** `displayName` is the account's name, which the owner can't read itself. */
  acceptInvite(input: {
    token: string;
    displayName?: string | null;
  }): Promise<OwnerMembership>;
  invites(input: { workspaceId: string }): Promise<Invite[]>;
  /** Admins: the models whose documents wait for an upgrade, and the devices they wait for. */
  pendingUpgrades(input: { workspaceId: string }): Promise<PendingUpgrade[]>;
  /** Admins: upgrades past the lagging devices; how many documents it upgraded, and how many failed. */
  forceUpgrade(input: {
    workspaceId: string;
    documentType: string;
  }): Promise<ForcedUpgrade>;
  invite(input: { token: string }): Promise<InvitePreview>;
  serverInfo(): Promise<ServerInfo>;
  createWorkspace(input: {
    requestId?: string;
    name: string;
    slug: string;
  }): Promise<CreateWorkspaceResult>;
  createProject(input: {
    workspaceId: string;
    key: string;
    name: string;
    restricted?: boolean;
    icon?: string;
    color?: string;
  }): Promise<CreateProjectResult>;
  setProjectKey(input: {
    workspaceId: string;
    projectId: string;
    key: string;
  }): Promise<string>;
  setHandle(input: { workspaceId: string; handle: string }): Promise<string>;
  /** On the owner: the caller's profile takes the account's name. Returns the handle. */
  setMemberName(
    input: { workspaceId: string; displayName: string },
    options?: { signal?: AbortSignal },
  ): Promise<string>;
  deleteWorkspaceDocument(input: {
    workspaceId: string;
    documentId: string;
  }): Promise<boolean>;
  clearDeadLetter(input: { remoteName: string; id: string }): Promise<boolean>;
  resolveRef(input: { workspaceId: string; ref: string }): Promise<RefResult>;
  firstSortKey(input: {
    workspaceId: string;
    projectId: string;
    statusId: string;
  }): Promise<string | null>;
  issueCounts(input: {
    workspaceId: string;
    projectId: string;
  }): Promise<IssueCounts>;
  issueGroups(input: {
    query: IssueQuery;
    /** Rows of each group's first page; 0 for counts only. */
    firstPerGroup?: number;
  }): Promise<IssueGroup[]>;
  listIssues(input: {
    query: IssueQuery;
    groupKey?: string | null;
    subGroupKey?: string | null;
    first?: number;
    after?: string | null;
  }): Promise<IssuePage>;
  listIssueIds(input: { query: IssueQuery; limit?: number }): Promise<string[]>;
  issuesByIds(input: {
    workspaceId: string;
    ids: string[];
  }): Promise<IssueRow[]>;
  /** At most 100 parents; rows by parent, then sortKey; 100 per parent. */
  issueChildren(input: {
    workspaceId: string;
    parentIds: string[];
    includeArchived?: boolean;
  }): Promise<IssueRow[]>;
  /** At most 500 ids; rows where an id is the source or the target. */
  issueRelations(input: {
    workspaceId: string;
    issueIds: string[];
  }): Promise<RelationRow[]>;
  searchIssues(input: {
    workspaceId: string;
    text: string;
    projectId?: string | null;
    includeArchived?: boolean;
    first?: number;
  }): Promise<SearchHit[]>;
  indexStatus(input: { workspaceId: string }): Promise<IndexStatus>;
  /** A plan's revisions, newest first; `first` at most 50. */
  planRevisions(input: {
    workspaceId: string;
    planId: string;
    revision?: number | null;
    withBody?: boolean;
    first?: number;
    after?: string | null;
  }): Promise<Page<PlanRevision>>;
  /** Plan activity of an issue or of one plan, newest first; `first` at most 100. */
  planActivity(input: {
    workspaceId: string;
    issueId?: string | null;
    planId?: string | null;
    first?: number;
    after?: string | null;
  }): Promise<Page<ActivityRow>>;
  /**
   * Calls `onBatch` for each `indexChanges` batch (06 "Live refresh"). Falls
   * back to polling `indexStatus` while the subscription can't connect; a
   * changed cursor arrives as a batch with `reset: true`. Returns a stop
   * function.
   */
  watchChanges(
    input: { workspaceId: string },
    onBatch: (batch: ChangeBatch) => void,
  ): () => void;
}

/** The GraphQL operations, by name: one per method, and the change feed. */
type OperationName =
  | Exclude<keyof IndexApi, "watchChanges">
  | "indexChanges"
  | "acceptInviteUnnamed"
  | "removeMembershipLegacy"
  | "membershipStatusLegacy";

/** The field an operation answers in, where it isn't the operation's name. */
const FIELD: Partial<Record<OperationName, string>> = {
  acceptInviteUnnamed: "acceptInvite",
  removeMembershipLegacy: "removeMembership",
  membershipStatusLegacy: "membershipStatus",
};

/** An owner from before M9 refused `acceptInvite`'s `displayName` argument as unknown. */
const unknownDisplayNameArgument = (error: unknown) =>
  error instanceof IndexApiError &&
  /Unknown argument "displayName"/.test(error.message);

/** A Switchboard up to 1.0.17 refuses the drive arguments and `requestId` as unknown. */
const beforeDrives = (error: unknown) =>
  error instanceof IndexApiError &&
  /Unknown argument "(driveId|membershipId|ownerUrl)"|Field "requestId" is not defined/.test(
    error.message,
  );

const ROW = `id projectId number key title statusId statusCategory priority sortKey
  assignees { address githubLogin } agentId agentUpdatedAt labelIds estimate startDate dueDate
  cycleId initiativeId parentId parentChain { id key title }
  childCount childDoneCount relationCount blocked source githubRepo
  githubNumber githubState hasConflict prStates planCount readyPlanCount
  openPlanCommentCount commentCount createdAt createdBy createdByKind
  updatedAt statusEnteredAt archivedAt headOperationIndex`;
const PAGE = `rows { ${ROW} } endCursor hasMore`;
const ACCOUNT = `address displayName homeUrl driveId documentId createdAt memberships { id workspaceId driveId ownerUrl slug name joinedAt leftAt }`;
const OWNER_MEMBERSHIP = `workspaceId driveId slug name role joinedAt restrictedDriveIds`;
const INVITE = `id role projectIds expiresAt maxUses uses createdBy createdAt revokedAt state url`;
const REF = `id key title`;
const ACTOR = `actor { kind address agentId label }`;

/** Every operation the client sends, by method name. */
export const INDEX_OPERATIONS = {
  account: `query Account { account { ${ACCOUNT} } }`,
  createAccount: `mutation CreateAccount($import: AccountImport) { createAccount(import: $import) { ${ACCOUNT} } }`,
  changeHome: `mutation ChangeHome($homeUrl: URL!) { changeHome(homeUrl: $homeUrl) { ${ACCOUNT} } }`,
  addMembership: `mutation AddMembership($input: MembershipInput!) { addMembership(input: $input) { ${ACCOUNT} } }`,
  removeMembership: `mutation RemoveMembership($workspaceId: PHID!, $driveId: PHID, $membershipId: OID, $ownerUrl: URL) { removeMembership(workspaceId: $workspaceId, driveId:$driveId,membershipId:$membershipId,ownerUrl:$ownerUrl) { ${ACCOUNT} } }`,
  removeMembershipLegacy: `mutation RemoveMembership($workspaceId: PHID!) { removeMembership(workspaceId: $workspaceId) { ${ACCOUNT} } }`,
  setAccountName: `mutation SetAccountName($displayName: String!) { setAccountName(displayName: $displayName) { ${ACCOUNT} } }`,
  registerDevice: `mutation RegisterDevice($input: DeviceInput!) { registerDevice(input: $input) }`,
  revokeDevice: `mutation RevokeDevice($switchboardKey: String!) { revokeDevice(switchboardKey: $switchboardKey) }`,
  attachReplica: `mutation AttachReplica($ownerUrl: URL!, $driveId: PHID!, $membershipId: OID, $expectedAppKey:String) { attachReplica(ownerUrl: $ownerUrl, driveId: $driveId, membershipId: $membershipId, expectedAppKey:$expectedAppKey) }`,
  detachReplica: `mutation DetachReplica($driveId: PHID!) { detachReplica(driveId: $driveId) }`,
  myMemberships: `query MyMemberships { myMemberships { ${OWNER_MEMBERSHIP} } }`,
  membershipStatus: `query MembershipStatus($workspaceId: PHID!, $driveId: PHID) { membershipStatus(workspaceId: $workspaceId,driveId:$driveId) { state slug name } }`,
  membershipStatusLegacy: `query MembershipStatus($workspaceId: PHID!) { membershipStatus(workspaceId: $workspaceId) { state slug name } }`,
  myDevices: `query MyDevices { myDevices { switchboardKey label clientVersion registeredAt revokedAt } }`,
  setRole: `mutation SetRole($input: SetRoleInput!) { setRole(input: $input) }`,
  removeMember: `mutation RemoveMember($workspaceId: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $workspaceId, address: $address) }`,
  leaveWorkspace: `mutation LeaveWorkspace($workspaceId: PHID!) { leaveWorkspace(workspaceId: $workspaceId) }`,
  setWorkspaceSlug: `mutation SetWorkspaceSlug($workspaceId: PHID!, $slug: String!) { setWorkspaceSlug(workspaceId: $workspaceId, slug: $slug) }`,
  deleteWorkspace: `mutation DeleteWorkspace($workspaceId: PHID!, $confirmSlug: String!) { deleteWorkspace(workspaceId: $workspaceId, confirmSlug: $confirmSlug) }`,
  moveWorkspace: `mutation MoveWorkspace($workspaceId: PHID!, $phase: MovePhase!, $peerUrl: URL!) { moveWorkspace(workspaceId: $workspaceId, phase: $phase, peerUrl: $peerUrl) { phase switchboard { address appKey url } pendingOperations error } }`,
  createInvite: `mutation CreateInvite($input: CreateInviteInput!) { createInvite(input: $input) { ${INVITE} } }`,
  revokeInvite: `mutation RevokeInvite($workspaceId: PHID!, $id: ID!) { revokeInvite(workspaceId: $workspaceId, id: $id) }`,
  acceptInvite: `mutation AcceptInvite($token: String!, $displayName: String) { acceptInvite(token: $token, displayName: $displayName) { ${OWNER_MEMBERSHIP} } }`,
  acceptInviteUnnamed: `mutation AcceptInvite($token: String!) { acceptInvite(token: $token) { ${OWNER_MEMBERSHIP} } }`,
  invites: `query Invites($workspaceId: PHID!) { invites(workspaceId: $workspaceId) { ${INVITE} } }`,
  pendingUpgrades: `query PendingUpgrades($workspaceId: PHID!) { pendingUpgrades(workspaceId: $workspaceId) { documentType toVersion release documents failed blockingDevices { switchboardKey label accountAddress clientVersion } } }`,
  forceUpgrade: `mutation ForceUpgrade($workspaceId: PHID!, $documentType: String!) { forceUpgrade(workspaceId: $workspaceId, documentType: $documentType) { upgraded failed } }`,
  invite: `query Invite($token: String!) { invite(token: $token) { state workspaceName workspaceIcon workspaceColor role inviterName } }`,
  serverInfo: `query ServerInfo { serverInfo { version minimumClientVersion appKey trustedTeamMode } }`,
  createWorkspace: `mutation CreateWorkspace($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { workspaceId driveId slug } }`,
  createProject: `mutation CreateProject($input: CreateProjectInput!) { createProject(input: $input) { projectId driveId key } }`,
  setProjectKey: `mutation SetProjectKey($workspaceId: PHID!, $projectId: PHID!, $key: String!) { setProjectKey(workspaceId: $workspaceId, projectId: $projectId, key: $key) }`,
  setHandle: `mutation SetHandle($workspaceId: PHID!, $handle: String!) { setHandle(workspaceId: $workspaceId, handle: $handle) }`,
  setMemberName: `mutation SetMemberName($workspaceId: PHID!, $displayName: String!) { setMemberName(workspaceId: $workspaceId, displayName: $displayName) }`,
  deleteWorkspaceDocument: `mutation DeleteWorkspaceDocument($workspaceId: PHID!, $documentId: PHID!) { deleteWorkspaceDocument(workspaceId: $workspaceId, documentId: $documentId) }`,
  clearDeadLetter: `mutation ClearDeadLetter($remoteName: String!, $id: String!) { clearDeadLetter(remoteName: $remoteName, id: $id) }`,
  resolveRef: `query ResolveRef($workspaceId: PHID!, $ref: String!) { resolveRef(workspaceId: $workspaceId, ref: $ref) { kind issueId planId projectId key } }`,
  firstSortKey: `query FirstSortKey($workspaceId: PHID!, $projectId: PHID!, $statusId: OID!) { firstSortKey(workspaceId: $workspaceId, projectId: $projectId, statusId: $statusId) }`,
  issueCounts: `query IssueCounts($workspaceId: PHID!, $projectId: PHID!) { issueCounts(workspaceId: $workspaceId, projectId: $projectId) { byStatus { id count } byLabel { id count } } }`,
  issueGroups: `query IssueGroups($query: IssueQuery!, $firstPerGroup: Int!) { issueGroups(query: $query, firstPerGroup: $firstPerGroup) { key subKey count estimateSum firstPage { ${PAGE} } } }`,
  listIssues: `query ListIssues($query: IssueQuery!, $groupKey: String, $subGroupKey: String, $first: Int!, $after: String) { listIssues(query: $query, groupKey: $groupKey, subGroupKey: $subGroupKey, first: $first, after: $after) { ${PAGE} } }`,
  listIssueIds: `query ListIssueIds($query: IssueQuery!, $limit: Int!) { listIssueIds(query: $query, limit: $limit) }`,
  issuesByIds: `query IssuesByIds($workspaceId: PHID!, $ids: [PHID!]!) { issuesByIds(workspaceId: $workspaceId, ids: $ids) { ${ROW} } }`,
  issueChildren: `query IssueChildren($workspaceId: PHID!, $parentIds: [PHID!]!, $includeArchived: Boolean!) { issueChildren(workspaceId: $workspaceId, parentIds: $parentIds, includeArchived: $includeArchived) { ${ROW} } }`,
  issueRelations: `query IssueRelations($workspaceId: PHID!, $issueIds: [PHID!]!) { issueRelations(workspaceId: $workspaceId, issueIds: $issueIds) { id kind sourceStatusCategory targetStatusCategory source { ${REF} } target { ${REF} } } }`,
  searchIssues: `query SearchIssues($workspaceId: PHID!, $text: String!, $projectId: PHID, $includeArchived: Boolean!, $first: Int!) { searchIssues(workspaceId: $workspaceId, text: $text, projectId: $projectId, includeArchived: $includeArchived, first: $first) { row { ${ROW} } rank titleMarked snippet snippetSource } }`,
  indexStatus: `query IndexStatus($workspaceId: PHID!) { indexStatus(workspaceId: $workspaceId) { state indexed total cursor error } }`,
  planRevisions: `query PlanRevisions($workspaceId: PHID!, $planId: PHID!, $revision: Int, $withBody: Boolean!, $first: Int!, $after: String) { planRevisions(workspaceId: $workspaceId, planId: $planId, revision: $revision, withBody: $withBody, first: $first, after: $after) { rows { revision revisionId title body charsAdded charsRemoved ${ACTOR} at operationId restoredFrom } endCursor hasMore } }`,
  planActivity: `query PlanActivity($workspaceId: PHID!, $issueId: PHID, $planId: PHID, $first: Int!, $after: String) { planActivity(workspaceId: $workspaceId, issueId: $issueId, planId: $planId, first: $first, after: $after) { rows { id issueId planId planNumber operationId type family ${ACTOR} at summary } endCursor hasMore } }`,
  indexChanges: `subscription IndexChanges($workspaceId: PHID!, $cursor: String) { indexChanges(workspaceId: $workspaceId, cursor: $cursor) { cursor changes { kind id projectId } reset } }`,
} as const satisfies Record<OperationName, string>;

/** A GraphQL error of the index subgraph; `code` is its `extensions.code` (18 "Errors"). */
export class IndexApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly extensions: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "IndexApiError";
  }
}

/** Throws `CLIENT_TOO_OLD` for a mutation while this build is below the server's minimum (15 "Upgrades and version skew"). */
export function refuseWhenOutdated(query: string): void {
  if (!query.trimStart().startsWith("mutation")) return;
  const minimum = updateRequiredFor();
  if (minimum !== undefined)
    throw new IndexApiError(
      "CLIENT_TOO_OLD",
      "Update the app to make changes.",
      { minimumClientVersion: minimum },
    );
}

/** The error code of anything a call threw: a GraphQL code, or `NETWORK`. */
export const errorCode = (error: unknown) =>
  error instanceof IndexApiError ? error.code : "NETWORK";

type GraphQLResponse = {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
};

/**
 * The index subgraph at `${origin}/graphql/issueyard`, called with the
 * signed-in user's bearer token.
 */
export function graphqlIndexApi(options: {
  origin: string;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  primaryDriveId?: string;
  /** Revalidate a browser's first read against the newly attached feed. */
  refreshOnSubscribe?: boolean;
  /** Polling interval of the change feed's fallback: 1 s on loopback, else 3 s. */
  pollMs?: number;
}): IndexApi {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const pollMs = options.pollMs ?? (isLoopback(options.origin) ? 1000 : 3000);
  async function call<T>(
    name: Exclude<OperationName, "indexChanges">,
    variables: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    refuseWhenOutdated(INDEX_OPERATIONS[name]);
    const token = await options.token();
    let response: Response;
    try {
      response = await fetchFn(`${options.origin}/graphql/issueyard`, {
        redirect: "error",
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...clientVersionHeaders,
          ...(options.primaryDriveId
            ? { "x-issueyard-drive-id": options.primaryDriveId }
            : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query: INDEX_OPERATIONS[name], variables }),
        signal,
      });
    } catch (error) {
      throw new IndexApiError("NETWORK", String(error));
    }
    const body = (await response.json().catch(() => ({}))) as GraphQLResponse;
    const first = body.errors?.[0];
    if (first) {
      const code = first.extensions?.code;
      throw new IndexApiError(
        typeof code === "string" ? code : "UNKNOWN",
        first.message,
        first.extensions,
      );
    }
    if (!response.ok || !body.data) {
      throw new IndexApiError(
        response.status === 401 ? "UNAUTHENTICATED" : "UNKNOWN",
        `HTTP ${response.status}`,
      );
    }
    return body.data[FIELD[name] ?? name] as T;
  }
  async function orBeforeDrives<T>(
    request: () => Promise<T>,
    legacy: () => Promise<T>,
  ) {
    try {
      return await request();
    } catch (error) {
      if (!beforeDrives(error)) throw error;
      return legacy();
    }
  }
  return {
    account: () => call("account"),
    createAccount: (input) =>
      call("createAccount", { import: input?.import ?? null }),
    changeHome: (input) => call("changeHome", input),
    addMembership: (input) => call("addMembership", { input }),
    removeMembership: (input) =>
      orBeforeDrives(
        () => call("removeMembership", input),
        () =>
          call("removeMembershipLegacy", { workspaceId: input.workspaceId }),
      ),
    setAccountName: (input) => call("setAccountName", input),
    registerDevice: (input) => call("registerDevice", { input }),
    revokeDevice: (input) => call("revokeDevice", input),
    attachReplica: (input) =>
      call("attachReplica", {
        ownerUrl: input.ownerUrl,
        driveId: input.driveId,
        membershipId: input.membershipId ?? null,
        ...(input.expectedAppKey
          ? { expectedAppKey: input.expectedAppKey }
          : {}),
      }),
    detachReplica: (input) => call("detachReplica", input),
    myMemberships: () => call("myMemberships"),
    membershipStatus: (input) =>
      orBeforeDrives(
        () => call("membershipStatus", input),
        () =>
          call("membershipStatusLegacy", { workspaceId: input.workspaceId }),
      ),
    myDevices: () => call("myDevices"),
    setRole: (input) =>
      call("setRole", {
        input: { ...input, projectIds: input.projectIds ?? null },
      }),
    removeMember: (input) => call("removeMember", input),
    leaveWorkspace: (input) => call("leaveWorkspace", input),
    setWorkspaceSlug: (input) => call("setWorkspaceSlug", input),
    deleteWorkspace: (input) => call("deleteWorkspace", input),
    moveWorkspace: (input) => call("moveWorkspace", input),
    createInvite: (input) =>
      call("createInvite", {
        input: {
          ...input,
          projectIds: input.projectIds ?? null,
          expiresInDays: input.expiresInDays ?? 7,
          maxUses: input.maxUses ?? 1,
        },
      }),
    revokeInvite: (input) => call("revokeInvite", input),
    acceptInvite: async ({ token, displayName }) => {
      if (displayName == null) return call("acceptInviteUnnamed", { token });
      try {
        return await call("acceptInvite", { token, displayName });
      } catch (error) {
        if (!unknownDisplayNameArgument(error)) throw error;
        return call("acceptInviteUnnamed", { token });
      }
    },
    invites: (input) => call("invites", input),
    pendingUpgrades: (input) => call("pendingUpgrades", input),
    forceUpgrade: (input) => call("forceUpgrade", input),
    invite: (input) => call("invite", input),
    serverInfo: () => call("serverInfo"),
    createWorkspace: (input) =>
      orBeforeDrives(
        () => call("createWorkspace", { input }),
        () =>
          call("createWorkspace", {
            input: { name: input.name, slug: input.slug },
          }),
      ),
    createProject: (input) =>
      call("createProject", {
        input: { ...input, restricted: input.restricted ?? false },
      }),
    setProjectKey: (input) => call("setProjectKey", input),
    setHandle: (input) => call("setHandle", input),
    setMemberName: (input, callOptions) =>
      call("setMemberName", input, callOptions?.signal),
    deleteWorkspaceDocument: (input) => call("deleteWorkspaceDocument", input),
    clearDeadLetter: (input) => call("clearDeadLetter", input),
    resolveRef: (input) => call("resolveRef", input),
    firstSortKey: (input) => call("firstSortKey", input),
    issueCounts: (input) => call("issueCounts", input),
    issueGroups: (input) =>
      call("issueGroups", {
        query: input.query,
        firstPerGroup: input.firstPerGroup ?? 0,
      }),
    listIssues: (input) =>
      call("listIssues", {
        query: input.query,
        groupKey: input.groupKey ?? null,
        subGroupKey: input.subGroupKey ?? null,
        first: input.first ?? 50,
        after: input.after ?? null,
      }),
    listIssueIds: (input) =>
      call("listIssueIds", { query: input.query, limit: input.limit ?? 5000 }),
    issuesByIds: async (input) =>
      input.ids.length === 0 ? [] : call("issuesByIds", input),
    issueChildren: async (input) =>
      input.parentIds.length === 0
        ? []
        : call("issueChildren", {
            ...input,
            includeArchived: input.includeArchived ?? false,
          }),
    issueRelations: async (input) =>
      input.issueIds.length === 0 ? [] : call("issueRelations", input),
    searchIssues: (input) =>
      call("searchIssues", {
        workspaceId: input.workspaceId,
        text: input.text,
        projectId: input.projectId ?? null,
        includeArchived: input.includeArchived ?? false,
        first: input.first ?? 20,
      }),
    indexStatus: (input) => call("indexStatus", input),
    planRevisions: (input) =>
      call("planRevisions", {
        workspaceId: input.workspaceId,
        planId: input.planId,
        revision: input.revision ?? null,
        withBody: input.withBody ?? false,
        first: input.first ?? 50,
        after: input.after ?? null,
      }),
    planActivity: (input) =>
      call("planActivity", {
        workspaceId: input.workspaceId,
        issueId: input.issueId ?? null,
        planId: input.planId ?? null,
        first: input.first ?? 100,
        after: input.after ?? null,
      }),
    watchChanges(input, onBatch) {
      return watchChanges({
        refreshOnSubscribe: options.refreshOnSubscribe,
        primaryDriveId: options.primaryDriveId,
        origin: options.origin,
        token: options.token,
        pollMs,
        workspaceId: input.workspaceId,
        onBatch,
        poll: () => call<IndexStatus>("indexStatus", input),
      });
    },
  };
}

const isLoopback = (origin: string) =>
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/.test(origin);
type WatchOptions = {
  primaryDriveId?: string;
  refreshOnSubscribe?: boolean;
  origin: string;
  token: () => Promise<string | undefined>;
  pollMs: number;
  workspaceId: string;
  onBatch: (batch: ChangeBatch) => void;
  poll: () => Promise<IndexStatus>;
};

/**
 * The `graphql-transport-ws` protocol over one socket, with reconnects and
 * backoff. While the socket is down it polls `indexStatus` while the tab is
 * visible, and reports a changed cursor as a reset batch.
 */
function watchChanges(options: WatchOptions): () => void {
  let stopped = false;
  let socket: WebSocket | undefined;
  let cursor: string | null = null;
  let backoff = 1000;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let connected = false;
  // An interruption may span the last change. A fresh subscription with
  // no cursor starts at the head, so waiting for another event can leave
  // a view stuck on the read that failed while the index was rebuilding.
  let interrupted = false;

  // On reconnect an offline edit can reach the owner after the first list
  // read, but before the first cursor. Neither the next poll nor the next
  // subscription event need ever differ. Recheck once at that boundary.
  const firstRead = () => cursor === null && options.refreshOnSubscribe;
  const needsPoll = () => !stopped && !connected;
  function schedulePoll() {
    if (!needsPoll() || pollTimer) return;
    pollTimer = setTimeout(() => void poll(), options.pollMs);
  }

  async function poll() {
    try {
      if (
        !needsPoll() ||
        (typeof document !== "undefined" &&
          document.visibilityState === "hidden")
      )
        return;
      const before = cursor;
      const status = await options.poll();
      if (!needsPoll() || cursor !== before) return;
      const refresh =
        interrupted ||
        firstRead() ||
        (cursor !== null && status.cursor !== cursor);
      cursor = status.cursor;
      interrupted = false;
      if (refresh) options.onBatch({ cursor, changes: [], reset: true });
    } catch {
      if (needsPoll()) interrupted = true;
    } finally {
      pollTimer = undefined;
      schedulePoll();
    }
  }

  const cancelled = () => stopped;
  const connect = async () => {
    if (cancelled()) return;
    if (typeof WebSocket === "undefined") {
      schedulePoll();
      return;
    }
    let token: string | undefined;
    try {
      token = await options.token();
    } catch {
      schedulePoll();
      return;
    }
    if (cancelled()) return;
    const url = `${options.origin.replace(/^http/, "ws")}/graphql/subscriptions`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, "graphql-transport-ws");
    } catch {
      schedulePoll();
      return;
    }
    socket = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "connection_init",
          // reactor-api reads `connectionParams.authorization`, lowercase.
          payload: token ? { authorization: `Bearer ${token}` } : {},
        }),
      );
    };
    ws.onmessage = (event) => {
      if (stopped || socket !== ws) return;
      const message = JSON.parse(String(event.data)) as {
        type: string;
        payload?: { data?: { indexChanges?: ChangeBatch }; message?: string };
      };
      if (message.type === "connection_ack") {
        connected = true;
        ws.send(
          JSON.stringify({
            id: "index",
            type: "subscribe",
            payload: {
              query: options.primaryDriveId
                ? `subscription PrimaryDriveChanges($workspaceId:PHID!,$cursor:String,$primaryDriveId:PHID!) {
                  indexChanges(workspaceId:$workspaceId,cursor:$cursor,primaryDriveId:$primaryDriveId) { cursor changes { kind id projectId } reset }
                }`
                : INDEX_OPERATIONS.indexChanges,
              variables: {
                workspaceId: options.workspaceId,
                cursor,
                primaryDriveId: options.primaryDriveId,
              },
            },
          }),
        );
        if (interrupted) {
          interrupted = false;
          options.onBatch({ cursor: cursor ?? "", changes: [], reset: true });
        }
      } else if (message.type === "next") {
        const batch = message.payload?.data?.indexChanges;
        if (batch) {
          backoff = 1000;
          const refresh = firstRead();
          cursor = batch.cursor;
          if (refresh) options.onBatch({ ...batch, reset: true });
          else if (batch.reset || batch.changes.length) options.onBatch(batch);
        }
      } else if (message.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
      } else if (message.type === "error" || message.type === "complete") {
        ws.close();
      }
    };
    ws.onclose = () => {
      const wasConnected = connected;
      connected = false;
      socket = undefined;
      if (stopped) return;
      if (wasConnected) {
        interrupted = true;
        options.onBatch({ cursor: cursor ?? "", changes: [], reset: true });
      }
      schedulePoll();
      reconnectTimer = setTimeout(() => void connect(), backoff);
      backoff = Math.min(backoff * 2, 30_000);
    };
  };

  void connect();
  schedulePoll();
  return () => {
    stopped = true;
    clearTimeout(pollTimer);
    clearTimeout(reconnectTimer);
    socket?.close();
  };
}
