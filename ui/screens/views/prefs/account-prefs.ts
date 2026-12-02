// Account preferences the lists write on ordinary navigation (03 "Account
// preferences"): the recent tickets and the last project opened. Those keys
// are written at most once a minute, with the latest value; until a write
// lands, this session's own values are read first.
import { useReactorClient, useUser } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AccountV1 } from "../../../../document-models/index.js";

const MINUTE = 60_000;
const RECENT_LIMIT = 10;

export type RecentTicket = { id: string; at: string };
type Preferences = Record<string, unknown>;

export type AccountPrefs =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; id: string; prefs: Preferences };

type Writer = {
  write: {
    execute(
      id: string,
      branch: string,
      actions: ReturnType<typeof AccountV1.actions.setPreference>[],
    ): Promise<{ written: Promise<unknown> }>;
  };
};

function parse(text: string | undefined): Preferences {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return typeof value === "object" && value ? (value as Preferences) : {};
  } catch {
    return {};
  }
}

/** The signed-in person's account document and its preferences. */
export function useAccountPrefs(): AccountPrefs {
  const client = useReactorClient();
  const address = useUser()?.address?.toLowerCase();
  const [prefs, setPrefs] = useState<AccountPrefs>(
    client && address ? { status: "loading" } : { status: "missing" },
  );
  useEffect(() => {
    if (!client || !address) return;
    let live = true;
    const load = async () => {
      try {
        const page = await client.find({ type: "ticket-landia/account" });
        const doc = page.results.find(
          (d) =>
            (
              d.state as { global?: { address?: string | null } }
            ).global?.address?.toLowerCase() === address,
        );
        if (!live) return;
        setPrefs(
          doc
            ? {
                status: "ready",
                id: doc.header.id,
                prefs: parse(
                  (doc.state as unknown as { global: { preferences: string } })
                    .global.preferences,
                ),
              }
            : { status: "missing" },
        );
      } catch {
        if (live) setPrefs({ status: "missing" });
      }
    };
    void load();
    const stop = client.subscribe(
      { type: "ticket-landia/account" },
      () => void load(),
    );
    return () => {
      live = false;
      stop();
    };
  }, [client, address]);
  return prefs;
}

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

/** Forgets the write times, for tests. */
export function resetThrottle() {
  lastWrite.clear();
  pending.clear();
}

// This session's values, read before the account's until the writes land.
type Session = {
  recent: Map<string, RecentTicket[]>;
  lastProject: Map<string, string>;
};
let session: Session = { recent: new Map(), lastProject: new Map() };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const changed = () => {
  session = { ...session };
  for (const listener of listeners) listener();
};

export function resetSessionPrefs() {
  session = { recent: new Map(), lastProject: new Map() };
  resetThrottle();
}

async function setPreference(
  client: Writer,
  accountId: string,
  input: { key: string; scope: string; itemId?: string; value: unknown },
) {
  const handle = await client.write.execute(accountId, "main", [
    AccountV1.actions.setPreference({
      key: input.key,
      scope: input.scope,
      itemId: input.itemId ?? null,
      value: JSON.stringify(input.value),
      at: new Date().toISOString(),
    }),
  ]);
  await handle.written;
}

/** Records that a ticket was opened, for the palette's Recent section. */
export function useRecordRecentTicket(workspaceId: string | undefined) {
  const client = useReactorClient() as unknown as Writer | undefined;
  const account = useAccountPrefs();
  const accountId = account.status === "ready" ? account.id : undefined;
  return useCallback(
    (ticketId: string) => {
      if (!workspaceId) return;
      const entry = { id: ticketId, at: new Date().toISOString() };
      const list = session.recent.get(workspaceId) ?? [];
      session.recent.set(
        workspaceId,
        [entry, ...list.filter((r) => r.id !== ticketId)].slice(
          0,
          RECENT_LIMIT,
        ),
      );
      changed();
      if (!client || !accountId) return;
      throttled(`recentTickets:${workspaceId}`, () =>
        setPreference(client, accountId, {
          key: "recentTickets",
          scope: workspaceId,
          itemId: entry.id,
          value: entry,
        }),
      );
    },
    [client, accountId, workspaceId],
  );
}

/** The last 10 tickets opened in a workspace, newest first. */
export function useRecentTickets(workspaceId: string | undefined) {
  const account = useAccountPrefs();
  const local = useSyncExternalStore(subscribe, () => session);
  if (!workspaceId) return [];
  const stored =
    account.status === "ready"
      ? ((account.prefs.recentTickets as Record<string, RecentTicket[]>)?.[
          workspaceId
        ] ?? [])
      : [];
  const merged = new Map<string, RecentTicket>();
  for (const entry of [...(local.recent.get(workspaceId) ?? []), ...stored])
    if (!merged.has(entry.id) || merged.get(entry.id)!.at < entry.at)
      merged.set(entry.id, entry);
  return [...merged.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT);
}

/** Stores the project last opened in the account (03, 12 §6). */
export function useRememberProject(workspaceId: string | undefined) {
  const client = useReactorClient() as unknown as Writer | undefined;
  const account = useAccountPrefs();
  const accountId = account.status === "ready" ? account.id : undefined;
  const stored =
    account.status === "ready" && workspaceId
      ? (account.prefs.lastProject as Record<string, string> | undefined)?.[
          workspaceId
        ]
      : undefined;
  return useCallback(
    (projectId: string) => {
      if (!workspaceId) return;
      if (session.lastProject.get(workspaceId) !== projectId) {
        session.lastProject.set(workspaceId, projectId);
        changed();
      }
      if (!client || !accountId || stored === projectId) return;
      throttled(`lastProject:${workspaceId}`, () =>
        setPreference(client, accountId, {
          key: "lastProject",
          scope: workspaceId,
          value: projectId,
        }),
      );
    },
    [client, accountId, workspaceId, stored],
  );
}

/** The project last opened: undefined while the account loads, null for none. */
export function useLastProject(
  workspaceId: string | undefined,
): string | null | undefined {
  const account = useAccountPrefs();
  const local = useSyncExternalStore(subscribe, () => session);
  if (!workspaceId) return null;
  const mine = local.lastProject.get(workspaceId);
  if (mine) return mine;
  if (account.status === "loading") return undefined;
  if (account.status === "missing") return null;
  return (
    (account.prefs.lastProject as Record<string, string> | undefined)?.[
      workspaceId
    ] ?? null
  );
}
