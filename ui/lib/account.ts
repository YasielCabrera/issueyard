// The signed-in account's document on its home (03 "Account"): the
// per-person preferences that follow the account to every device. This is
// the only reader and writer of the account document in the UI.
//
// The document is found among the documents Connect's reactor holds (the
// onboarding attaches the home drive), by type and the signed-in address, so
// reading it needs no request to the Switchboard. Every screen shares one
// lookup and one subscription.
import type { Organization } from "./organization-owner.js";
import { useDriveSession } from "./drive-context.js";
import { useUser } from "@powerhousedao/reactor-browser";
import { useReactorClient } from "./reactor.js";
import { Account } from "document-models/account";
import { useCallback, useSyncExternalStore } from "react";
import { at } from "./dispatch.js";
import { accountDocument, seenFromHere } from "./home-store.js";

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
      /** The name teammates see (03 "Account"); null until the account chooses one. */
      displayName: string | null;
      /** The home the registry names; null before `INIT_ACCOUNT`. */
      homeUrl: string | null;
      devices: AccountDevice[];
      preferences: Preferences;
      /** The workspaces the account belongs to, left ones excluded. */
      memberships: AccountMembership[];
      inactiveWorkspaceIds?: string[];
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
  reload?: () => void;
  /** `displayName` as this Connect's account document holds it. */
  localName?: string | null;
};

const stores = new Map<Client, Map<string, Store>>();
const MISSING: AccountState = { status: "missing" };
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/**
 * Names this session saved on the home, by address, with `baseline`, the
 * local document's name when it was saved. The saved name shows while the
 * local document still has `baseline`; any change to it ends the entry.
 */
const savedNames = new Map<string, { name: string; baseline: string | null }>();

function shownName(address: string, local: string | null) {
  const saved = savedNames.get(address);
  if (!saved) return local;
  if (local === saved.baseline) return saved.name;
  savedNames.delete(address);
  return local;
}

/** Set when the name gate should stay quiet for the rest of the session. */
let nameGateQuiet = false;

/** Keeps the name gate from asking again this session: the home has a name, or the user went on without one. */
export function quietNameGate() {
  nameGateQuiet = true;
}

export const isNameGateQuiet = () => nameGateQuiet;

/** Shows `name`, just saved on the home, until this Connect's account document changes. */
export function showSavedNameUntilSynced(address: string, name: string) {
  const key = address.toLowerCase();
  const held = [...stores.values()].flatMap((byAddress) => {
    const store = byAddress.get(key);
    return store?.state.status === "ready" ? [store] : [];
  });
  savedNames.set(key, { name, baseline: held[0]?.localName ?? null });
  for (const store of held) {
    if (store.state.status !== "ready") continue;
    store.state = {
      ...store.state,
      displayName: shownName(key, store.localName ?? null),
    };
    for (const listener of store.listeners) listener();
  }
}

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
  let latest = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const retryIn = (ms: number) => {
    retry = setTimeout(() => {
      // Nobody reads this account now, such as after a sign-out.
      if (created.listeners.size === 0) retryIn(ms);
      else void load(Math.min(ms * 2, RETRY_MAX_MS));
    }, ms);
  };
  // A failed read says nothing about the account: the one already read
  // stays, and the read is sent again until the Switchboard answers.
  const load = async (retryMs = RETRY_FIRST_MS) => {
    const read = ++latest;
    clearTimeout(retry);
    try {
      let page = await client.find({ type: ACCOUNT_TYPE });
      const candidates = new Map<string, (typeof page.results)[number]>();
      const cursors = new Set<string>();
      for (;;) {
        if (read !== latest) return;
        for (const d of page.results) {
          if (
            (
              d.state as { global?: { address?: string | null } }
            ).global?.address?.toLowerCase() === address
          )
            candidates.set(d.header.id, d);
        }
        if (!page.next) {
          if (page.nextCursor) throw new Error("Incomplete account listing");
          break;
        }
        if (page.nextCursor && cursors.has(page.nextCursor))
          throw new Error("Repeated account page");
        if (page.nextCursor) cursors.add(page.nextCursor);
        page = await page.next();
      }
      const pinned = accountDocument(address);
      const document = pinned
        ? candidates.get(pinned)
        : candidates.size === 1
          ? [...candidates.values()][0]
          : undefined;
      if (!document && (pinned || candidates.size)) {
        publish({ status: "loading" });
        retryIn(retryMs);
        return;
      }
      const memberships =
        (
          document?.state as
            | { global?: { memberships?: AccountMembership[] } }
            | undefined
        )?.global?.memberships ?? [];
      created.localName =
        (
          document?.state as
            | { global?: { displayName?: string | null } }
            | undefined
        )?.global?.displayName ?? null;
      publish(
        document
          ? {
              status: "ready",
              id: document.header.id,
              displayName: shownName(address, created.localName),
              homeUrl:
                seenFromHere(
                  (document.state as { global?: { homeUrl?: string | null } })
                    .global?.homeUrl ?? "",
                ) || null,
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
              memberships: memberships.filter((m) => !m.leftAt),
              inactiveWorkspaceIds: memberships
                .filter((m) => m.leftAt)
                .map((m) => m.workspaceId),
            }
          : MISSING,
      );
    } catch {
      if (read !== latest) return;
      if (created.state.status !== "ready") publish({ status: "loading" });
      retryIn(retryMs);
    }
  };
  void load();
  created.reload = () => void load();
  const unsubscribe = client.subscribe(
    { type: ACCOUNT_TYPE },
    () => void load(),
  );
  created.stop = () => {
    latest += 1;
    clearTimeout(retry);
    unsubscribe();
  };
  return created;
}

export function reloadAccount(address: string) {
  for (const byAddress of stores.values())
    byAddress.get(address.toLowerCase())?.reload?.();
}

/** The signed-in person's account document and its preferences. */
export function useAccount(): AccountState {
  const client = useReactorClient();
  const address = useUser()?.address?.toLowerCase();
  const drive = useDriveSession();
  const store =
    client && address && !drive ? storeFor(client, address) : undefined;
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

type PreferenceState =
  | { status: "loading" | "missing" }
  | { status: "ready"; preferences: Preferences };

// A drive app cannot open or create a second, private account drive.
// Reuse the account model's exact validation and merge rules for personal
// settings stored in this browser. Never write them to the shared workspace.
export function drivePreferences(address: string, owner: Organization) {
  const key =
    "issueyard:drive-preferences:v1:" +
    JSON.stringify([
      address.toLowerCase(),
      owner.origin,
      owner.appKey,
      owner.workspaceId,
      owner.driveId,
    ]);
  const listeners = new Set<() => void>();
  const read = () => {
    try {
      return localStorage.getItem(key) ?? "{}";
    } catch {
      return "{}";
    }
  };
  let value = read();
  let state: PreferenceState = {
    status: "ready",
    preferences: parsePreferences(value),
  };
  function notify() {
    state = { status: "ready", preferences: parsePreferences(value) };
    for (const listener of listeners) listener();
  }
  function reload() {
    const saved = read();
    if (saved !== value) {
      value = saved;
      notify();
    }
  }
  function changed(event: StorageEvent) {
    if (event.key === null || event.key === key) reload();
  }
  return {
    sessionKey: key,
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      if (!listeners.size) {
        window.addEventListener("storage", changed);
        reload();
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) window.removeEventListener("storage", changed);
      };
    },
    set(input: PreferenceInput) {
      const initial = Account.utils.createDocument();
      initial.state.global.preferences = read();
      const doc = Account.reducer(initial, setPreferenceAction(input));
      const failure = doc.operations.global.at(-1)?.error;
      if (failure) throw new Error(failure);
      const next = doc.state.global.preferences ?? "{}";
      if (next === value && next === read()) return;
      localStorage.setItem(key, next);
      value = next;
      notify();
    },
  };
}

const noPreferences = () => () => {};
export function usePreferenceState(): PreferenceState {
  const account = useAccount();
  const preferences = useDriveSession()?.preferences;
  return useSyncExternalStore(
    preferences?.subscribe ?? noPreferences,
    preferences?.snapshot ?? (() => account),
  );
}

/** Writes one preference to the account; a no-op while there is none. */
export function useSetPreference() {
  const client = useReactorClient();
  const account = useAccount();
  const local = useDriveSession()?.preferences;
  const id = account.status === "ready" ? account.id : undefined;
  return useCallback(
    async (input: PreferenceInput) => {
      if (local) return local.set(input);
      if (!client || !id) return;
      const handle = await client.write.execute(id, "main", [
        setPreferenceAction(input),
      ]);
      await handle.written;
    },
    [client, id, local],
  );
}

/** The account's preferences and a setter for an account-wide key. */
export function useAccountPreferences() {
  const account = usePreferenceState();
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

// Only writes to the shared account need throttling. Drive preferences
// must already be durable if Connect closes immediately after navigation.
const saveLocal = (_key: string, send: () => Promise<void>) => {
  void send().catch(() => undefined);
};

export function usePreferenceQueue() {
  return useDriveSession() ? saveLocal : throttled;
}

// Keep optimistic session state separate even when another user opens
// this same workspace without tearing down the host page.
export function usePreferenceSessionKey(workspaceId: string | undefined) {
  return useDriveSession()?.preferences.sessionKey ?? workspaceId ?? "";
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
  savedNames.clear();
  nameGateQuiet = false;
  for (const byAddress of stores.values())
    for (const store of byAddress.values()) store.stop?.();
  stores.clear();
}

/** Records that an issue was opened, for the palette's Recent section. */
export function useRecordRecentIssue(workspaceId: string | undefined) {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const queue = usePreferenceQueue();
  const write = useSetPreference();
  return useCallback(
    (issueId: string) => {
      if (!workspaceId) return;
      const entry = { id: issueId, at: at() };
      const list = session.recent.get(sessionKey) ?? [];
      session.recent.set(
        sessionKey,
        [entry, ...list.filter((r) => r.id !== issueId)].slice(0, RECENT_LIMIT),
      );
      sessionChanged();
      queue(`recentIssues:${workspaceId}`, () =>
        write({
          key: "recentIssues",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [write, workspaceId, queue, sessionKey],
  );
}

/** The last 10 issues opened in a workspace, newest first. */
export function useRecentIssues(workspaceId: string | undefined) {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const account = usePreferenceState();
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
  for (const entry of [...(local.recent.get(sessionKey) ?? []), ...stored])
    if (!merged.has(entry.id) || merged.get(entry.id)!.at < entry.at)
      merged.set(entry.id, entry);
  return [...merged.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT);
}

const storedLastProject = (account: PreferenceState, workspaceId: string) =>
  account.status === "ready"
    ? (account.preferences.lastProject as Record<string, string> | undefined)?.[
        workspaceId
      ]
    : undefined;

/** Stores the project last opened in the account (03, 12 §6). */
export function useRememberProject(workspaceId: string | undefined) {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const queue = usePreferenceQueue();
  const write = useSetPreference();
  const account = usePreferenceState();
  const ready = account.status === "ready";
  const stored = workspaceId ? storedLastProject(account, workspaceId) : null;
  return useCallback(
    (projectId: string) => {
      if (!workspaceId) return;
      if (session.lastProject.get(sessionKey) !== projectId) {
        session.lastProject.set(sessionKey, projectId);
        sessionChanged();
      }
      if (!ready || stored === projectId) return;
      queue(`lastProject:${workspaceId}`, () =>
        write({ key: "lastProject", scope: workspaceId, value: projectId }),
      );
    },
    [write, workspaceId, ready, stored, queue, sessionKey],
  );
}

/** The project last opened: undefined while the account loads, null for none. */
export function useLastProject(
  workspaceId: string | undefined,
): string | null | undefined {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const account = usePreferenceState();
  const local = useSession();
  if (!workspaceId) return null;
  const mine = local.lastProject.get(sessionKey);
  if (mine) return mine;
  if (account.status === "loading") return undefined;
  return storedLastProject(account, workspaceId) ?? null;
}

/** The recent list `key` under a workspace, this session's entries first. */
function mergedRecent(
  account: PreferenceState,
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
  account: PreferenceState,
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
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const account = usePreferenceState();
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
  const written = local.projectOrder.get(sessionKey);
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
      local.recentProjects.get(sessionKey),
      "recentProjects",
      workspaceId,
    ).map((r) => r.id),
  };
}

/** Records that a project was opened, for the switcher's Recently opened. */
export function useRecordRecentProject(workspaceId: string | undefined) {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const queue = usePreferenceQueue();
  const write = useSetPreference();
  return useCallback(
    (projectId: string) => {
      if (!workspaceId) return;
      const list = session.recentProjects.get(sessionKey) ?? [];
      if (list[0]?.id === projectId) return;
      const entry = { id: projectId, at: at() };
      session.recentProjects.set(
        sessionKey,
        [entry, ...list.filter((r) => r.id !== projectId)].slice(
          0,
          RECENT_LIMIT,
        ),
      );
      sessionChanged();
      queue(`recentProjects:${workspaceId}`, () =>
        write({
          key: "recentProjects",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [write, workspaceId, queue, sessionKey],
  );
}

/**
 * Stars or unstars a project, hides or shows it, and reorders the projects
 * of a workspace (12 §4.1).
 */
export function useProjectListEditor(workspaceId: string | undefined) {
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const write = useSetPreference();
  const account = usePreferenceState();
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
      session.projectOrder.set(sessionKey, { order: value, replaced });
      sessionChanged();
      return write({ key: "projectOrder", scope: workspaceId, value }).catch(
        () => {
          session.projectOrder.delete(sessionKey);
          sessionChanged();
        },
      );
    },
    [write, workspaceId, account, sessionKey],
  );
  return { starred, hidden, order, star, hide, reorder };
}
