// The one client of the index subgraph (18) that the ticket and settings
// screens use. Every GraphQL operation they send is in INDEX_OPERATIONS, which
// tests/ui/index-api.test.ts validates against the SDL that
// subgraphs/ticket-landia/schema.ts produces, so a field renamed in the
// contract fails a test. Tests render screens against a fake that implements
// IndexApi.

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
  homeUrl: string;
  driveId: string;
  documentId: string;
  memberships: Membership[];
  createdAt: string;
};

export type ServerInfo = {
  version: string;
  minimumClientVersion: string;
  appKey: string;
  trustedTeamMode: boolean;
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

export type TicketRef = { id: string; key: string | null; title: string };

/** The columns of TicketRow the ticket screens read. */
export type TicketSummary = {
  id: string;
  projectId: string;
  key: string | null;
  title: string;
  statusId: string;
  statusCategory: StatusCategory;
  priority: Priority;
  sortKey: string;
  parentId: string | null;
  assignees: { address: string | null; githubLogin: string | null }[];
  archivedAt: string | null;
};

export type RelationRow = {
  id: string;
  kind: RelationKind;
  source: TicketRef;
  target: TicketRef;
  sourceStatusCategory: StatusCategory;
  targetStatusCategory: StatusCategory;
};

export type RefResult = {
  kind: "TICKET" | "PLAN" | "MOVED" | "DELETED" | "NOT_FOUND";
  ticketId: string | null;
  projectId: string | null;
  key: string | null;
};

export type TicketCounts = {
  byStatus: { id: string; count: number }[];
  byLabel: { id: string; count: number }[];
};

export type SearchResult = { row: TicketSummary };

export interface IndexApi {
  account(): Promise<AccountInfo | null>;
  createAccount(): Promise<AccountInfo>;
  serverInfo(): Promise<ServerInfo>;
  createWorkspace(input: {
    name: string;
    slug: string;
  }): Promise<CreateWorkspaceResult>;
  createProject(input: {
    workspaceId: string;
    key: string;
    name: string;
  }): Promise<CreateProjectResult>;
  setProjectKey(input: {
    workspaceId: string;
    projectId: string;
    key: string;
  }): Promise<string>;
  setHandle(input: { workspaceId: string; handle: string }): Promise<string>;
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
  ticketCounts(input: {
    workspaceId: string;
    projectId: string;
  }): Promise<TicketCounts>;
  ticketChildren(input: {
    workspaceId: string;
    parentIds: string[];
  }): Promise<TicketSummary[]>;
  ticketRelations(input: {
    workspaceId: string;
    ticketIds: string[];
  }): Promise<RelationRow[]>;
  searchTickets(input: {
    workspaceId: string;
    text: string;
    projectId?: string | null;
  }): Promise<SearchResult[]>;
}

const SUMMARY = `id projectId key title statusId statusCategory priority sortKey parentId assignees { address githubLogin } archivedAt`;
const ACCOUNT = `address homeUrl driveId documentId createdAt memberships { id workspaceId driveId ownerUrl slug name joinedAt leftAt }`;
const REF = `id key title`;

/** Every operation the client sends, by method name. */
export const INDEX_OPERATIONS = {
  account: `query Account { account { ${ACCOUNT} } }`,
  createAccount: `mutation CreateAccount { createAccount { ${ACCOUNT} } }`,
  serverInfo: `query ServerInfo { serverInfo { version minimumClientVersion appKey trustedTeamMode } }`,
  createWorkspace: `mutation CreateWorkspace($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { workspaceId driveId slug } }`,
  createProject: `mutation CreateProject($input: CreateProjectInput!) { createProject(input: $input) { projectId driveId key } }`,
  setProjectKey: `mutation SetProjectKey($workspaceId: PHID!, $projectId: PHID!, $key: String!) { setProjectKey(workspaceId: $workspaceId, projectId: $projectId, key: $key) }`,
  setHandle: `mutation SetHandle($workspaceId: PHID!, $handle: String!) { setHandle(workspaceId: $workspaceId, handle: $handle) }`,
  deleteWorkspaceDocument: `mutation DeleteWorkspaceDocument($workspaceId: PHID!, $documentId: PHID!) { deleteWorkspaceDocument(workspaceId: $workspaceId, documentId: $documentId) }`,
  clearDeadLetter: `mutation ClearDeadLetter($remoteName: String!, $id: String!) { clearDeadLetter(remoteName: $remoteName, id: $id) }`,
  resolveRef: `query ResolveRef($workspaceId: PHID!, $ref: String!) { resolveRef(workspaceId: $workspaceId, ref: $ref) { kind ticketId projectId key } }`,
  firstSortKey: `query FirstSortKey($workspaceId: PHID!, $projectId: PHID!, $statusId: OID!) { firstSortKey(workspaceId: $workspaceId, projectId: $projectId, statusId: $statusId) }`,
  ticketCounts: `query TicketCounts($workspaceId: PHID!, $projectId: PHID!) { ticketCounts(workspaceId: $workspaceId, projectId: $projectId) { byStatus { id count } byLabel { id count } } }`,
  ticketChildren: `query TicketChildren($workspaceId: PHID!, $parentIds: [PHID!]!) { ticketChildren(workspaceId: $workspaceId, parentIds: $parentIds) { ${SUMMARY} } }`,
  ticketRelations: `query TicketRelations($workspaceId: PHID!, $ticketIds: [PHID!]!) { ticketRelations(workspaceId: $workspaceId, ticketIds: $ticketIds) { id kind sourceStatusCategory targetStatusCategory source { ${REF} } target { ${REF} } } }`,
  searchTickets: `query SearchTickets($workspaceId: PHID!, $text: String!, $projectId: PHID) { searchTickets(workspaceId: $workspaceId, text: $text, projectId: $projectId) { row { ${SUMMARY} } } }`,
} as const satisfies Record<keyof IndexApi, string>;

/** A GraphQL error of the index subgraph; `code` is its `extensions.code` (18 "Errors"). */
export class IndexApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "IndexApiError";
  }
}

/** The error code of anything a call threw: a GraphQL code, or `NETWORK`. */
export const errorCode = (error: unknown) =>
  error instanceof IndexApiError ? error.code : "NETWORK";

type GraphQLResponse = {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

/**
 * The index subgraph at `${origin}/graphql/ticket-landia`, called with the
 * signed-in user's bearer token.
 */
export function graphqlIndexApi(options: {
  origin: string;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
}): IndexApi {
  const fetchFn = options.fetch ?? fetch;
  async function call<T>(
    name: keyof IndexApi,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const token = await options.token();
    let response: Response;
    try {
      response = await fetchFn(`${options.origin}/graphql/ticket-landia`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query: INDEX_OPERATIONS[name], variables }),
      });
    } catch (error) {
      throw new IndexApiError("NETWORK", String(error));
    }
    const body = (await response.json().catch(() => ({}))) as GraphQLResponse;
    const first = body.errors?.[0];
    if (first) {
      throw new IndexApiError(
        first.extensions?.code ?? "UNKNOWN",
        first.message,
      );
    }
    if (!response.ok || !body.data) {
      throw new IndexApiError(
        response.status === 401 ? "UNAUTHENTICATED" : "UNKNOWN",
        `HTTP ${response.status}`,
      );
    }
    return body.data[name] as T;
  }
  return {
    account: () => call("account"),
    createAccount: () => call("createAccount"),
    serverInfo: () => call("serverInfo"),
    createWorkspace: (input) => call("createWorkspace", { input }),
    createProject: (input) =>
      call("createProject", { input: { ...input, restricted: false } }),
    setProjectKey: (input) => call("setProjectKey", input),
    setHandle: (input) => call("setHandle", input),
    deleteWorkspaceDocument: (input) => call("deleteWorkspaceDocument", input),
    clearDeadLetter: (input) => call("clearDeadLetter", input),
    resolveRef: (input) => call("resolveRef", input),
    firstSortKey: (input) => call("firstSortKey", input),
    ticketCounts: (input) => call("ticketCounts", input),
    ticketChildren: (input) => call("ticketChildren", input),
    ticketRelations: (input) => call("ticketRelations", input),
    searchTickets: (input) =>
      call("searchTickets", { ...input, projectId: input.projectId ?? null }),
  };
}
