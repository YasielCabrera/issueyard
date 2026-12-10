// The signed-in account's document on its home (03 "Account"): the
// per-person preferences that follow the account to every device. This is
// the only reader and writer of the account document in the UI.
//
// The document is found among the documents Connect's reactor holds (the
// onboarding attaches the home drive), by type and the signed-in address, so
// reading it needs no request to the Switchboard. Every screen shares one
// lookup and one subscription.
import { useUser } from "@powerhousedao/reactor-browser";
import { useReactorClient } from "./reactor.js";
import { Account } from "document-models/account";
import { useCallback, useSyncExternalStore } from "react";
import { at } from "./dispatch.js";

export const ACCOUNT_TYPE = "issueyard/account";

export type RecentIssue = { id: string; at: string };

export type Preferences = {
  "issue.openMode"?: "panel" | "page";
  "issue.activityOrder"?: "oldest" | "newest";
  [key: string]: unknown;
};

/** A workspace in the account registry (03 "Account"). */
export type AccountMembership = {
  id: string;
  workspaceId: string;
  driveId: string;
  ownerUrl: string;
  slug: string;
  name: string;
  joinedAt: string;
  leftAt?: string | null;
};

/** A device in the account registry (03 "Account"), revoked ones included. */
export type AccountDevice = {
  id: string;
  label: string;
  switchboardKey: string;
  registeredAt: string;
  lastSeenAt?: string | null;
  revokedAt?: string | null;
};

export type AccountState =
  | { status: "loading" }
  | { status: "missing" }
  | {
      status: "ready";
      id: string;
      /** The home the registry names; null before `INIT_ACCOUNT`. */
      homeUrl: string | null;
      devices: AccountDevice[];
      preferences: Preferences;
      /** The workspaces the account belongs to, left ones excluded. */
      memberships: AccountMembership[];
    };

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
              homeUrl:
                (document.state as { global?: { homeUrl?: string | null } })
                  .global?.homeUrl ?? null,
              devices:
                (
                  document.state as {
                    global?: { devices?: AccountDevice[] };
                  }
                ).global?.devices ?? [],
              preferences: parsePreferences(
                (document.state as { global?: { preferences?: string } }).global
                  ?.preferences,
              ),
              memberships: (
                (
                  document.state as {
                    global?: { memberships?: AccountMembership[] };
                  }
                ).global?.memberships ?? []
              ).filter((m) => !m.leftAt),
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
  recent: Map<string, RecentIssue[]>;
  lastProject: Map<string, string>;
  recentProjects: Map<string, RecentIssue[]>;
  /**
   * A project order this session wrote, by workspace, and the stored order
   * it replaced (as JSON): it is read while the stored order is unchanged.
   */
  projectOrder: Map<string, { order: string[]; replaced: string }>;
};
let session: Session = {
  recent: new Map(),
  lastProject: new Map(),
  recentProjects: new Map(),
  projectOrder: new Map(),
};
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
  session = {
    recent: new Map(),
    lastProject: new Map(),
    recentProjects: new Map(),
    projectOrder: new Map(),
  };
  lastWrite.clear();
  pending.clear();
  for (const byAddress of stores.values())
    for (const store of byAddress.values()) store.stop?.();
  stores.clear();
}

/** Records that an issue was opened, for the palette's Recent section. */
export function useRecordRecentIssue(workspaceId: string | undefined) {
  const write = useSetPreference();
  return useCallback(
    (issueId: string) => {
      if (!workspaceId) return;
      const entry = { id: issueId, at: at() };
      const list = session.recent.get(workspaceId) ?? [];
      session.recent.set(
        workspaceId,
        [entry, ...list.filter((r) => r.id !== issueId)].slice(0, RECENT_LIMIT),
      );
      sessionChanged();
      throttled(`recentIssues:${workspaceId}`, () =>
        write({
          key: "recentIssues",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [write, workspaceId],
  );
}

/** The last 10 issues opened in a workspace, newest first. */
export function useRecentIssues(workspaceId: string | undefined) {
  const account = useAccount();
  const local = useSession();
  if (!workspaceId) return [];
  const stored =
    account.status === "ready"
      ? ((
          account.preferences.recentIssues as
            | Record<string, RecentIssue[]>
            | undefined
        )?.[workspaceId] ?? [])
      : [];
  const merged = new Map<string, RecentIssue>();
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

/** The recent list `key` under a workspace, this session's entries first. */
function mergedRecent(
  account: AccountState,
  local: RecentIssue[] | undefined,
  key: string,
  workspaceId: string,
) {
  const stored =
    account.status === "ready"
      ? ((
          account.preferences[key] as Record<string, RecentIssue[]> | undefined
        )?.[workspaceId] ?? [])
      : [];
  const merged = new Map<string, RecentIssue>();
  for (const entry of [...(local ?? []), ...stored])
    if (!merged.has(entry.id) || merged.get(entry.id)!.at < entry.at)
      merged.set(entry.id, entry);
  return [...merged.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT);
}

export type ProjectLists = {
  /** Starred project ids by position (03 `starredProjects`). */
  starred: string[];
  /** Hidden project ids (03 `hiddenProjects`). */
  hidden: Set<string>;
  /** The last 10 projects opened, newest first (03 `recentProjects`). */
  recent: string[];
  /** Project ids in the order the sidebar shows them (03 `projectOrder`). */
  order: string[];
  /** The position a newly starred project takes: after every other. */
  nextPosition: number;
};

const nestedList = <T>(
  account: AccountState,
  key: string,
  workspaceId: string,
): T[] =>
  account.status === "ready"
    ? ((account.preferences[key] as Record<string, T[]> | undefined)?.[
        workspaceId
      ] ?? [])
    : [];

/** A workspace's starred, hidden, recently opened and ordered projects (12 §4.1). */
export function useProjectLists(workspaceId: string | undefined): ProjectLists {
  const account = useAccount();
  const local = useSession();
  if (!workspaceId)
    return {
      starred: [],
      hidden: new Set(),
      recent: [],
      order: [],
      nextPosition: 0,
    };
  const nested = <T>(key: string) => nestedList<T>(account, key, workspaceId);
  const stars = nested<{ id: string; position: number }>("starredProjects")
    .slice()
    .sort((a, b) => a.position - b.position);
  const storedOrder = nested<string>("projectOrder");
  const written = local.projectOrder.get(workspaceId);
  return {
    order:
      written && written.replaced === JSON.stringify(storedOrder)
        ? written.order
        : storedOrder,
    starred: stars.map((s) => s.id),
    nextPosition: (stars.at(-1)?.position ?? -1) + 1,
    hidden: new Set(nested<{ id: string }>("hiddenProjects").map((h) => h.id)),
    recent: mergedRecent(
      account,
      local.recentProjects.get(workspaceId),
      "recentProjects",
      workspaceId,
    ).map((r) => r.id),
  };
}

/** Records that a project was opened, for the switcher's Recently opened. */
export function useRecordRecentProject(workspaceId: string | undefined) {
  const write = useSetPreference();
  return useCallback(
    (projectId: string) => {
      if (!workspaceId) return;
      const list = session.recentProjects.get(workspaceId) ?? [];
      if (list[0]?.id === projectId) return;
      const entry = { id: projectId, at: at() };
      session.recentProjects.set(
        workspaceId,
        [entry, ...list.filter((r) => r.id !== projectId)].slice(
          0,
          RECENT_LIMIT,
        ),
      );
      sessionChanged();
      throttled(`recentProjects:${workspaceId}`, () =>
        write({
          key: "recentProjects",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [write, workspaceId],
  );
}

/**
 * Stars or unstars a project, hides or shows it, and reorders the projects
 * of a workspace (12 §4.1).
 */
export function useProjectListEditor(workspaceId: string | undefined) {
  const write = useSetPreference();
  const account = useAccount();
  const lists = useProjectLists(workspaceId);
  const { starred, hidden, order, nextPosition } = lists;
  const star = useCallback(
    (projectId: string, on: boolean) =>
      workspaceId
        ? write({
            key: "starredProjects",
            scope: workspaceId,
            itemId: projectId,
            value: on ? { id: projectId, position: nextPosition } : null,
          })
        : Promise.resolve(),
    [write, workspaceId, nextPosition],
  );
  const hide = useCallback(
    (projectId: string, on: boolean) =>
      workspaceId
        ? write({
            key: "hiddenProjects",
            scope: workspaceId,
            itemId: projectId,
            value: on ? { id: projectId } : null,
          })
        : Promise.resolve(),
    [write, workspaceId],
  );
  // The new order shows at once: the account document reloads only after
  // the write lands (see `Session.projectOrder`).
  const reorder = useCallback(
    (projectIds: string[]) => {
      if (!workspaceId) return Promise.resolve();
      const value = projectIds.slice(0, 200);
      const replaced = JSON.stringify(
        nestedList<string>(account, "projectOrder", workspaceId),
      );
      session.projectOrder.set(workspaceId, { order: value, replaced });
      sessionChanged();
      return write({ key: "projectOrder", scope: workspaceId, value }).catch(
        () => {
          session.projectOrder.delete(workspaceId);
          sessionChanged();
        },
      );
    },
    [write, workspaceId, account],
  );
  return { starred, hidden, order, star, hide, reorder };
}
