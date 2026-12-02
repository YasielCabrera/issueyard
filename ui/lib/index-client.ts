// The one client of the index subgraph (18). Lists, counts, search, refs and
// the change feed go through it; tests give screens a fake with the same
// interface. tests/views/index-client-contract.test.ts checks every document
// below against the SDL of 18 and these types against the subgraph's schema.
import { createContext, createElement, useContext } from "react";
import type { ReactNode } from "react";

export type StatusCategory =
  | "BACKLOG"
  | "UNSTARTED"
  | "STARTED"
  | "COMPLETED"
  | "CANCELED";
export type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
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

export type TicketQuery = {
  workspaceId: string;
  projectId?: string | null;
  filters: Record<string, unknown>[];
  search?: string | null;
  includeArchived: boolean;
  group: GroupField;
  subGroup: GroupField;
  ordering: { field: OrderField; direction: "ASC" | "DESC" };
  subTickets: "ALL" | "TOP_LEVEL";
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
export type TicketRef = { id: string; key?: string | null; title: string };

export type TicketRow = {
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
  labelIds: readonly string[];
  estimate?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  cycleId?: string | null;
  initiativeId?: string | null;
  parentId?: string | null;
  parentChain: readonly TicketRef[];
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

export type TicketPage = {
  rows: TicketRow[];
  endCursor?: string | null;
  hasMore: boolean;
};
export type TicketGroup = {
  key: string;
  subKey?: string | null;
  count: number;
  estimateSum?: number | null;
  firstPage?: TicketPage | null;
};
export type SearchHit = {
  row: TicketRow;
  rank: number;
  titleMarked?: string | null;
  snippet?: string | null;
  snippetSource?: "DESCRIPTION" | "COMMENT" | null;
};
export type RefResult = {
  kind: "TICKET" | "PLAN" | "MOVED" | "DELETED" | "NOT_FOUND";
  ticketId?: string | null;
  planId?: string | null;
  projectId?: string | null;
  key?: string | null;
};
export type IndexStatus = {
  state: "BUILDING" | "READY" | "ERROR";
  indexed: number;
  total: number;
  cursor: string;
  error?: string | null;
};
export type Change = {
  kind: "TICKET" | "PROJECT" | "PLAN" | "CYCLE" | "INITIATIVE" | "MEMBER";
  id: string;
  projectId?: string | null;
};
export type ChangeBatch = { cursor: string; changes: Change[]; reset: boolean };

export type ListArgs = {
  groupKey?: string | null;
  subGroupKey?: string | null;
  first?: number;
  after?: string | null;
};
export type SearchArgs = {
  projectId?: string | null;
  includeArchived?: boolean;
  first?: number;
};

/** A GraphQL error with the catalog code of 18 "Errors". */
export class IndexError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly extensions: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "IndexError";
  }
}

export interface IndexClient {
  ticketGroups(
    query: TicketQuery,
    firstPerGroup?: number,
  ): Promise<TicketGroup[]>;
  listTickets(query: TicketQuery, args?: ListArgs): Promise<TicketPage>;
  listTicketIds(query: TicketQuery, limit?: number): Promise<string[]>;
  ticketsByIds(workspaceId: string, ids: string[]): Promise<TicketRow[]>;
  searchTickets(
    workspaceId: string,
    text: string,
    args?: SearchArgs,
  ): Promise<SearchHit[]>;
  resolveRef(workspaceId: string, ref: string): Promise<RefResult>;
  firstSortKey(
    workspaceId: string,
    projectId: string,
    statusId: string,
  ): Promise<string | null>;
  indexStatus(workspaceId: string): Promise<IndexStatus>;
  /** Deletes a view, ticket or other workspace document (18 "Administrative mutations"). */
  deleteWorkspaceDocument(
    workspaceId: string,
    documentId: string,
  ): Promise<boolean>;
  /**
   * Calls `onBatch` for each `indexChanges` batch (06 "Live refresh"). Falls
   * back to polling `indexStatus` while the subscription can't connect; a
   * changed cursor arrives as a batch with `reset: true`. Returns a stop
   * function.
   */
  watchChanges(
    workspaceId: string,
    onBatch: (batch: ChangeBatch) => void,
  ): () => void;
}

const ROW = `
  id projectId number key title statusId statusCategory priority sortKey
  assignees { address githubLogin } agentId labelIds estimate startDate dueDate
  cycleId initiativeId parentId parentChain { id key title }
  childCount childDoneCount relationCount blocked source githubRepo
  githubNumber githubState hasConflict prStates planCount readyPlanCount
  openPlanCommentCount commentCount createdAt createdBy createdByKind
  updatedAt statusEnteredAt archivedAt headOperationIndex`;
const PAGE = `rows { ${ROW} } endCursor hasMore`;

/** The operations the client sends, by name; the contract test validates each. */
export const DOCUMENTS = {
  ticketGroups: `query TicketGroups($query: TicketQuery!, $firstPerGroup: Int!) {
    ticketGroups(query: $query, firstPerGroup: $firstPerGroup) {
      key subKey count estimateSum firstPage { ${PAGE} }
    }
  }`,
  listTickets: `query ListTickets($query: TicketQuery!, $groupKey: String, $subGroupKey: String, $first: Int!, $after: String) {
    listTickets(query: $query, groupKey: $groupKey, subGroupKey: $subGroupKey, first: $first, after: $after) { ${PAGE} }
  }`,
  listTicketIds: `query ListTicketIds($query: TicketQuery!, $limit: Int!) {
    listTicketIds(query: $query, limit: $limit)
  }`,
  ticketsByIds: `query TicketsByIds($workspaceId: PHID!, $ids: [PHID!]!) {
    ticketsByIds(workspaceId: $workspaceId, ids: $ids) { ${ROW} }
  }`,
  searchTickets: `query SearchTickets($workspaceId: PHID!, $text: String!, $projectId: PHID, $includeArchived: Boolean!, $first: Int!) {
    searchTickets(workspaceId: $workspaceId, text: $text, projectId: $projectId, includeArchived: $includeArchived, first: $first) {
      row { ${ROW} } rank titleMarked snippet snippetSource
    }
  }`,
  resolveRef: `query ResolveRef($workspaceId: PHID!, $ref: String!) {
    resolveRef(workspaceId: $workspaceId, ref: $ref) { kind ticketId planId projectId key }
  }`,
  firstSortKey: `query FirstSortKey($workspaceId: PHID!, $projectId: PHID!, $statusId: OID!) {
    firstSortKey(workspaceId: $workspaceId, projectId: $projectId, statusId: $statusId)
  }`,
  indexStatus: `query IndexStatus($workspaceId: PHID!) {
    indexStatus(workspaceId: $workspaceId) { state indexed total cursor error }
  }`,
  deleteWorkspaceDocument: `mutation DeleteWorkspaceDocument($workspaceId: PHID!, $documentId: PHID!) {
    deleteWorkspaceDocument(workspaceId: $workspaceId, documentId: $documentId)
  }`,
  indexChanges: `subscription IndexChanges($workspaceId: PHID!, $cursor: String) {
    indexChanges(workspaceId: $workspaceId, cursor: $cursor) { cursor changes { kind id projectId } reset }
  }`,
} as const;

type GraphQLResponse<T> = {
  data?: T | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
};

export type HttpIndexClientOptions = {
  /** The Switchboard's origin, `http://127.0.0.1:4001`. */
  origin: string;
  /** The caller's bearer token, when signed in. */
  token: () => Promise<string | undefined>;
  /** Polling interval of the fallback: 1 s locally, 3 s against a hosted Switchboard. */
  pollMs?: number;
  fetchFn?: typeof fetch;
};

const isLoopback = (origin: string) =>
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/.test(origin);

/** An `IndexClient` over HTTP at `/graphql/ticket-landia` and graphql-ws at `/graphql/subscriptions`. */
export function createHttpIndexClient(
  options: HttpIndexClientOptions,
): IndexClient {
  const fetchFn = options.fetchFn ?? ((...args) => fetch(...args));
  const endpoint = `${options.origin}/graphql/ticket-landia`;
  const pollMs = options.pollMs ?? (isLoopback(options.origin) ? 1000 : 3000);

  async function request<T>(
    document: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    const token = await options.token();
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query: document, variables }),
    });
    const body = (await response
      .json()
      .catch(() => ({}))) as GraphQLResponse<T>;
    const error = body.errors?.[0];
    if (error) {
      const raw = error.extensions?.code;
      const code = typeof raw === "string" ? raw : "UNKNOWN";
      throw new IndexError(code, error.message, error.extensions);
    }
    if (!response.ok || !body.data)
      throw new IndexError("UNKNOWN", `HTTP ${response.status}`);
    return body.data;
  }

  return {
    async ticketGroups(query, firstPerGroup = 0) {
      const data = await request<{ ticketGroups: TicketGroup[] }>(
        DOCUMENTS.ticketGroups,
        { query, firstPerGroup },
      );
      return data.ticketGroups;
    },
    async listTickets(query, args = {}) {
      const data = await request<{ listTickets: TicketPage }>(
        DOCUMENTS.listTickets,
        {
          query,
          groupKey: args.groupKey ?? null,
          subGroupKey: args.subGroupKey ?? null,
          first: args.first ?? 50,
          after: args.after ?? null,
        },
      );
      return data.listTickets;
    },
    async listTicketIds(query, limit = 5000) {
      const data = await request<{ listTicketIds: string[] }>(
        DOCUMENTS.listTicketIds,
        { query, limit },
      );
      return data.listTicketIds;
    },
    async ticketsByIds(workspaceId, ids) {
      if (ids.length === 0) return [];
      const data = await request<{ ticketsByIds: TicketRow[] }>(
        DOCUMENTS.ticketsByIds,
        { workspaceId, ids },
      );
      return data.ticketsByIds;
    },
    async searchTickets(workspaceId, text, args = {}) {
      const data = await request<{ searchTickets: SearchHit[] }>(
        DOCUMENTS.searchTickets,
        {
          workspaceId,
          text,
          projectId: args.projectId ?? null,
          includeArchived: args.includeArchived ?? false,
          first: args.first ?? 20,
        },
      );
      return data.searchTickets;
    },
    async resolveRef(workspaceId, ref) {
      const data = await request<{ resolveRef: RefResult }>(
        DOCUMENTS.resolveRef,
        { workspaceId, ref },
      );
      return data.resolveRef;
    },
    async firstSortKey(workspaceId, projectId, statusId) {
      const data = await request<{ firstSortKey: string | null }>(
        DOCUMENTS.firstSortKey,
        { workspaceId, projectId, statusId },
      );
      return data.firstSortKey;
    },
    async indexStatus(workspaceId) {
      const data = await request<{ indexStatus: IndexStatus }>(
        DOCUMENTS.indexStatus,
        { workspaceId },
      );
      return data.indexStatus;
    },
    async deleteWorkspaceDocument(workspaceId, documentId) {
      const data = await request<{ deleteWorkspaceDocument: boolean }>(
        DOCUMENTS.deleteWorkspaceDocument,
        { workspaceId, documentId },
      );
      return data.deleteWorkspaceDocument;
    },
    watchChanges(workspaceId, onBatch) {
      return watchChanges({
        origin: options.origin,
        token: options.token,
        pollMs,
        workspaceId,
        onBatch,
        poll: () => this.indexStatus(workspaceId),
      });
    },
  };
}

type WatchOptions = {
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

  const schedulePoll = () => {
    if (stopped || connected || pollTimer) return;
    pollTimer = setTimeout(async () => {
      pollTimer = undefined;
      const visible =
        typeof document === "undefined" ||
        document.visibilityState !== "hidden";
      if (visible && !connected) {
        try {
          const status = await options.poll();
          if (cursor !== null && status.cursor !== cursor && !connected)
            options.onBatch({
              cursor: status.cursor,
              changes: [],
              reset: true,
            });
          cursor = status.cursor;
        } catch {
          // Polling again is the retry.
        }
      }
      schedulePoll();
    }, options.pollMs);
  };

  const connect = async () => {
    if (stopped) return;
    if (typeof WebSocket === "undefined") {
      schedulePoll();
      return;
    }
    const token = await options.token();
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
          payload: token ? { Authorization: `Bearer ${token}` } : {},
        }),
      );
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        type: string;
        payload?: { data?: { indexChanges?: ChangeBatch }; message?: string };
      };
      if (message.type === "connection_ack") {
        connected = true;
        backoff = 1000;
        ws.send(
          JSON.stringify({
            id: "index",
            type: "subscribe",
            payload: {
              query: DOCUMENTS.indexChanges,
              variables: { workspaceId: options.workspaceId, cursor },
            },
          }),
        );
      } else if (message.type === "next") {
        const batch = message.payload?.data?.indexChanges;
        if (batch) {
          cursor = batch.cursor;
          options.onBatch(batch);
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
      if (wasConnected)
        options.onBatch({ cursor: cursor ?? "", changes: [], reset: true });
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

const IndexClientContext = createContext<IndexClient | null | undefined>(
  undefined,
);

/**
 * Provides the index client. `null` means this Connect has no Switchboard to
 * ask (a browser-only Connect while offline), so lists show the connection
 * message of 06 "Empty and loading states".
 */
export function IndexClientProvider(props: {
  client: IndexClient | null;
  children: ReactNode;
}) {
  return createElement(
    IndexClientContext.Provider,
    { value: props.client },
    props.children,
  );
}

export function useIndexClient(): IndexClient | null {
  const client = useContext(IndexClientContext);
  if (client === undefined)
    throw new Error("useIndexClient needs an IndexClientProvider");
  return client;
}

/** The index client, or null outside a workspace (the shell's palette). */
export function useOptionalIndexClient(): IndexClient | null {
  return useContext(IndexClientContext) ?? null;
}
