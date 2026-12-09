// The inbox's client (18 "Inbox and dashboards"), over the bare index transport.
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { useIndexGraphql, type IndexGraphql } from "../../lib/index-graphql.js";
import { switchboardOrigin } from "../../lib/use-index-api.js";
import { INBOX_OPERATIONS } from "./operations.js";

export type NotificationType =
  | "ASSIGNED"
  | "MENTIONED"
  | "COMMENTED"
  | "STATUS_CHANGED"
  | "REACTED"
  | "PLAN_READY"
  | "PLAN_COMMENTED"
  | "AGENT_STARTED"
  | "GITHUB_CONFLICT"
  | "SYNC_ERROR"
  | "EDIT_NOT_APPLIED"
  | "FORGED_OPERATION"
  | "SYNC_STUCK";

export type InboxActor = {
  kind: "HUMAN" | "AGENT" | "BOT" | "GITHUB";
  address: string | null;
  agentId: string | null;
  label: string | null;
};

export type InboxItem = {
  id: string;
  type: NotificationType;
  createdAt: string;
  readAt: string | null;
  snoozedUntil: string | null;
  projectId: string | null;
  projectKey: string | null;
  ticketId: string | null;
  ticketKey: string | null;
  ticketTitle: string | null;
  ticketStatusId: string | null;
  ticketArchived: boolean;
  planId: string | null;
  planNumber: number | null;
  commentId: string | null;
  actor: InboxActor;
  payload: Record<string, unknown>;
  excerpt: string | null;
};

export type InboxFilter = {
  types?: NotificationType[];
  projectIds?: string[];
  includeRead: boolean;
  includeSnoozed: boolean;
};

export type InboxPage = {
  rows: InboxItem[];
  endCursor: string | null;
  hasMore: boolean;
};

export type InboxTotals = { unread: number; newestCreatedAt: string | null };

/** "Notifications are paused": jobs the notifier failed on, seen by owners and admins. */
export type NotifierStatus = {
  paused: boolean;
  count: number;
  error: string | null;
  at: string | null;
};

export interface InboxApi {
  inbox(input: {
    workspaceId: string;
    filter?: InboxFilter;
    first?: number;
    after?: string | null;
  }): Promise<InboxPage>;
  /** One of the caller's own items by id, or null when it is deleted, hidden or not theirs. */
  item(workspaceId: string, id: string): Promise<InboxItem | null>;
  count(workspaceId: string): Promise<InboxTotals>;
  /** Null for anyone but an owner or admin. */
  status(workspaceId: string): Promise<NotifierStatus | null>;
  /** Reprocesses the failed jobs; returns how many got through. */
  retry(workspaceId: string): Promise<number>;
  setRead(workspaceId: string, ids: string[], read: boolean): Promise<number>;
  markAllRead(workspaceId: string, filter?: InboxFilter): Promise<number>;
  /** `until: null` unsnoozes. */
  snooze(
    workspaceId: string,
    ids: string[],
    until: string | null,
  ): Promise<number>;
  remove(workspaceId: string, ids: string[]): Promise<number>;
  removeWhere(
    workspaceId: string,
    kind: "READ" | "COMPLETED_TICKETS",
  ): Promise<number>;
  setAutoWatch(workspaceId: string, autoWatch: boolean | null): Promise<void>;
  /** Calls `onCount` for each `inboxChanged` push; returns the stop function. */
  watch(
    workspaceId: string,
    onCount: (totals: InboxTotals) => void,
  ): () => void;
}

/** 11 "Index subgraph API": Connect polls `inboxCount` every 30 s while the subscription is down. */
export const POLL_MS = 30_000;

type Socket = { origin: string; token: () => Promise<string | undefined> };

/** `inboxChanged` over `graphql-transport-ws`, reconnecting with backoff; polls `inboxCount` meanwhile. */
function watchCount(
  socket: Socket,
  send: IndexGraphql,
  workspaceId: string,
  onCount: (totals: InboxTotals) => void,
): () => void {
  let stopped = false;
  let ws: WebSocket | undefined;
  let connected = false;
  let backoff = 1000;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  const poll = async () => {
    try {
      onCount(
        (
          await send<{ inboxCount: InboxTotals }>(INBOX_OPERATIONS.inboxCount, {
            workspaceId,
          })
        ).inboxCount,
      );
    } catch {
      // The next poll is the retry.
    }
  };
  const timer = setInterval(() => {
    const visible =
      typeof document === "undefined" || document.visibilityState !== "hidden";
    if (!connected && visible) void poll();
  }, POLL_MS);
  const connect = async () => {
    if (stopped || typeof WebSocket === "undefined") return;
    const token = await socket.token();
    try {
      ws = new WebSocket(
        `${socket.origin.replace(/^http/, "ws")}/graphql/subscriptions`,
        "graphql-transport-ws",
      );
    } catch {
      return;
    }
    const current = ws;
    current.onopen = () =>
      current.send(
        JSON.stringify({
          type: "connection_init",
          // reactor-api reads `connectionParams.authorization`, lowercase.
          payload: token ? { authorization: `Bearer ${token}` } : {},
        }),
      );
    current.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        type: string;
        payload?: { data?: { inboxChanged?: InboxTotals } };
      };
      if (message.type === "connection_ack") {
        connected = true;
        backoff = 1000;
        current.send(
          JSON.stringify({
            id: "inbox",
            type: "subscribe",
            payload: {
              query: INBOX_OPERATIONS.inboxChanged,
              variables: { workspaceId },
            },
          }),
        );
        void poll();
      } else if (message.type === "next") {
        const totals = message.payload?.data?.inboxChanged;
        if (totals) onCount(totals);
      } else if (message.type === "ping")
        current.send(JSON.stringify({ type: "pong" }));
      else if (message.type === "error" || message.type === "complete")
        current.close();
    };
    current.onclose = () => {
      connected = false;
      if (stopped) return;
      reconnect = setTimeout(() => void connect(), backoff);
      backoff = Math.min(backoff * 2, 30_000);
    };
  };
  void poll();
  void connect();
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(reconnect);
    ws?.close();
  };
}

export function graphqlInboxApi(send: IndexGraphql, socket: Socket): InboxApi {
  const run = async <T>(
    name: keyof typeof INBOX_OPERATIONS,
    variables: Record<string, unknown>,
    field: string,
  ) =>
    (await send<Record<string, T>>(INBOX_OPERATIONS[name], variables))[field];
  return {
    inbox: ({ workspaceId, filter, first = 50, after }) =>
      run<InboxPage>("inbox", { workspaceId, filter, first, after }, "inbox"),
    item: (workspaceId, id) =>
      run<InboxItem | null>("inboxItem", { workspaceId, id }, "inboxItem"),
    count: (workspaceId) =>
      run<InboxTotals>("inboxCount", { workspaceId }, "inboxCount"),
    status: (workspaceId) =>
      run<NotifierStatus | null>(
        "notifierStatus",
        { workspaceId },
        "notifierStatus",
      ),
    retry: (workspaceId) =>
      run<number>("retryNotifier", { workspaceId }, "retryNotifier"),
    setRead: (workspaceId, ids, read) =>
      run<number>(
        "setNotificationsRead",
        { workspaceId, ids, read },
        "setNotificationsRead",
      ),
    markAllRead: (workspaceId, filter) =>
      run<number>(
        "markAllNotificationsRead",
        { workspaceId, filter },
        "markAllNotificationsRead",
      ),
    snooze: (workspaceId, ids, until) =>
      run<number>(
        "snoozeNotifications",
        { workspaceId, ids, until },
        "snoozeNotifications",
      ),
    remove: (workspaceId, ids) =>
      run<number>(
        "deleteNotifications",
        { workspaceId, ids },
        "deleteNotifications",
      ),
    removeWhere: (workspaceId, kind) =>
      run<number>(
        "deleteNotificationsWhere",
        { workspaceId, kind },
        "deleteNotificationsWhere",
      ),
    setAutoWatch: async (workspaceId, autoWatch) => {
      await run("setAutoWatch", { workspaceId, autoWatch }, "setAutoWatch");
    },
    watch: (workspaceId, onCount) =>
      watchCount(socket, send, workspaceId, onCount),
  };
}

const InboxApiContext = createContext<InboxApi | null>(null);

/** Puts `api` in place of the Switchboard's inbox fields, for tests. */
export function InboxApiProvider(props: {
  api: InboxApi;
  children: ReactNode;
}) {
  return createElement(
    InboxApiContext.Provider,
    { value: props.api },
    props.children,
  );
}

/** The inbox client, or undefined while Connect has no Switchboard. */
export function useInboxApi(): InboxApi | undefined {
  const provided = useContext(InboxApiContext);
  const send = useIndexGraphql();
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      provided ??
      (send && origin
        ? graphqlInboxApi(send, { origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, send, origin],
  );
}
