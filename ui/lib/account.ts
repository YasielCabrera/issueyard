// The signed-in account's document on its home (03 "Account"): the
// per-person preferences that follow the account to every device. This is
// the only reader and writer of the account document in the UI.
//
// The document is found among the documents Connect's reactor holds (the
// onboarding attaches the home drive), by type and the signed-in address, so
// reading it needs no request to the Switchboard. Every screen shares one
// lookup and one subscription.
import { useReactorClient, useUser } from "@powerhousedao/reactor-browser";
import { Account } from "document-models/account";
import { useCallback, useSyncExternalStore } from "react";
import { at } from "./dispatch.js";

export const ACCOUNT_TYPE = "ticket-landia/account";

export type RecentTicket = { id: string; at: string };

export type Preferences = {
  "ticket.openMode"?: "panel" | "page";
  "ticket.activityOrder"?: "oldest" | "newest";
  [key: string]: unknown;
};

export type AccountState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; id: string; preferences: Preferences };

export function parsePreferences(text: string | null | undefined): Preferences {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Preferences) : {};
  } catch {
    return {};
  }
}

type Client = NonNullable<ReturnType<typeof useReactorClient>>;
type SetPreference = ReturnType<typeof Account.actions.setPreference>;

/** One lookup of the account document, shared by every hook that reads it. */
type Store = {
  state: AccountState;
  listeners: Set<() => void>;
  stop?: () => void;
};

const stores = new Map<Client, Map<string, Store>>();
const MISSING: AccountState = { status: "missing" };

function storeFor(client: Client, address: string): Store {
  let byAddress = stores.get(client);
  if (!byAddress) {
    byAddress = new Map();
    stores.set(client, byAddress);
  }
  let store = byAddress.get(address);
  if (store) return store;
  const created: Store = { state: { status: "loading" }, listeners: new Set() };
  store = created;
  byAddress.set(address, created);
  const publish = (state: AccountState) => {
    created.state = state;
    for (const listener of created.listeners) listener();
  };
  const load = async () => {
    try {
      const page = await client.find({ type: ACCOUNT_TYPE });
      const document = page.results.find(
        (d) =>
          (
            d.state as { global?: { address?: string | null } }
          ).global?.address?.toLowerCase() === address,
      );
      publish(
        document
          ? {
              status: "ready",
              id: document.header.id,
              preferences: parsePreferences(
                (document.state as { global?: { preferences?: string } }).global
                  ?.preferences,
              ),
            }
          : MISSING,
      );
    } catch {
      publish(MISSING);
    }
  };
  void load();
  created.stop = client.subscribe({ type: ACCOUNT_TYPE }, () => void load());
  return created;
}

/** The signed-in person's account document and its preferences. */
export function useAccount(): AccountState {
  const client = useReactorClient();
  const address = useUser()?.address?.toLowerCase();
  const store = client && address ? storeFor(client, address) : undefined;
  return useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        if (!store) return () => undefined;
        store.listeners.add(listener);
        return () => store.listeners.delete(listener);
      },
      [store],
    ),
    () => store?.state ?? MISSING,
  );
}

export type PreferenceInput = {
  key: string;
  /** The workspace or project id a nested key is under. */
  scope?: string;
  /** The item of a per-item list; a null value removes it. */
  itemId?: string;
  value: unknown;
};

const setPreferenceAction = (input: PreferenceInput): SetPreference =>
  Account.actions.setPreference({
    key: input.key,
    scope: input.scope ?? null,
    itemId: input.itemId ?? null,
    value: input.value === null ? null : JSON.stringify(input.value),
    at: at(),
  });

/** Writes one preference to the account; a no-op while there is none. */
export function useSetPreference() {
  const client = useReactorClient();
  const account = useAccount();
  const id = account.status === "ready" ? account.id : undefined;
  return useCallback(
    async (input: PreferenceInput) => {
      if (!client || !id) return;
      const handle = await client.write.execute(id, "main", [
        setPreferenceAction(input),
      ]);
      await handle.written;
    },
    [client, id],
  );
}

/** The account's preferences and a setter for an account-wide key. */
export function useAccountPreferences() {
  const account = useAccount();
  const write = useSetPreference();
  const set = useCallback(
    (key: string, value: unknown) => write({ key, value }),
    [write],
  );
  return {
    preferences: account.status === "ready" ? account.preferences : {},
    set,
    ready: account.status === "ready",
  };
}

// Six keys change on ordinary navigation (03 "Account preferences"); each is
// written at most once a minute per churn key, with the latest value, so a
// session writes at most 60 operations an hour for each. Until a write lands,
// this session's own values are read first.
const MINUTE = 60_000;
const RECENT_LIMIT = 10;
const lastWrite = new Map<string, number>();
const pending = new Map<string, { send: () => Promise<void> }>();

/**
 * Sends `send` now when `key` wasn't written in the last minute; otherwise
 * once the minute is over, with the latest `send` given for that key.
 */
export function throttled(key: string, send: () => Promise<void>) {
  const queued = pending.get(key);
  if (queued) {
    queued.send = send;
    return;
  }
  const wait = (lastWrite.get(key) ?? -Infinity) + MINUTE - Date.now();
  if (wait <= 0) {
    lastWrite.set(key, Date.now());
    void send().catch(() => undefined);
    return;
  }
  const entry = { send };
  pending.set(key, entry);
  setTimeout(() => {
    pending.delete(key);
    lastWrite.set(key, Date.now());
    void entry.send().catch(() => undefined);
  }, wait);
}

type Session = {
  recent: Map<string, RecentTicket[]>;
  lastProject: Map<string, string>;
};
let session: Session = { recent: new Map(), lastProject: new Map() };
const sessionListeners = new Set<() => void>();
const subscribeSession = (listener: () => void) => {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
};
const sessionChanged = () => {
  session = { ...session };
  for (const listener of sessionListeners) listener();
};
const useSession = () => useSyncExternalStore(subscribeSession, () => session);

/** Forgets this session's values, write times and lookups, for tests. */
export function resetAccountSession() {
  session = { recent: new Map(), lastProject: new Map() };
  lastWrite.clear();
  pending.clear();
  for (const byAddress of stores.values())
    for (const store of byAddress.values()) store.stop?.();
  stores.clear();
}

/** Records that a ticket was opened, for the palette's Recent section. */
export function useRecordRecentTicket(workspaceId: string | undefined) {
  const write = useSetPreference();
  return useCallback(
    (ticketId: string) => {
      if (!workspaceId) return;
      const entry = { id: ticketId, at: at() };
      const list = session.recent.get(workspaceId) ?? [];
      session.recent.set(
        workspaceId,
        [entry, ...list.filter((r) => r.id !== ticketId)].slice(
          0,
          RECENT_LIMIT,
        ),
      );
      sessionChanged();
      throttled(`recentTickets:${workspaceId}`, () =>
        write({
          key: "recentTickets",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [write, workspaceId],
  );
}

/** The last 10 tickets opened in a workspace, newest first. */
export function useRecentTickets(workspaceId: string | undefined) {
  const account = useAccount();
  const local = useSession();
  if (!workspaceId) return [];
  const stored =
    account.status === "ready"
      ? ((
          account.preferences.recentTickets as
            | Record<string, RecentTicket[]>
            | undefined
        )?.[workspaceId] ?? [])
      : [];
  const merged = new Map<string, RecentTicket>();
  for (const entry of [...(local.recent.get(workspaceId) ?? []), ...stored])
    if (!merged.has(entry.id) || merged.get(entry.id)!.at < entry.at)
      merged.set(entry.id, entry);
  return [...merged.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT);
}

const storedLastProject = (account: AccountState, workspaceId: string) =>
  account.status === "ready"
    ? (account.preferences.lastProject as Record<string, string> | undefined)?.[
        workspaceId
      ]
    : undefined;

/** Stores the project last opened in the account (03, 12 §6). */
export function useRememberProject(workspaceId: string | undefined) {
  const write = useSetPreference();
  const account = useAccount();
  const ready = account.status === "ready";
  const stored = workspaceId ? storedLastProject(account, workspaceId) : null;
  return useCallback(
    (projectId: string) => {
      if (!workspaceId) return;
      if (session.lastProject.get(workspaceId) !== projectId) {
        session.lastProject.set(workspaceId, projectId);
        sessionChanged();
      }
      if (!ready || stored === projectId) return;
      throttled(`lastProject:${workspaceId}`, () =>
        write({ key: "lastProject", scope: workspaceId, value: projectId }),
      );
    },
    [write, workspaceId, ready, stored],
  );
}

/** The project last opened: undefined while the account loads, null for none. */
export function useLastProject(
  workspaceId: string | undefined,
): string | null | undefined {
  const account = useAccount();
  const local = useSession();
  if (!workspaceId) return null;
  const mine = local.lastProject.get(workspaceId);
  if (mine) return mine;
  if (account.status === "loading") return undefined;
  return storedLastProject(account, workspaceId) ?? null;
}
