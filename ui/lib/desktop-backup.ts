/**
 * The desktop backup and restore (15 "Desktop backup"): the shell's half
 * through `window.phDesktop`, and the local Switchboard's half through
 * `/api/issueyard/bootstrap/backup` and `/api/issueyard/bootstrap/restore`.
 */

/** What the desktop shell's bridge offers the backup. */
export type DesktopShell = {
  /** The folder the person picks, or null when they cancel. */
  pickBackupFolder: () => Promise<string | null>;
  /** Stops and starts the stack, then opens `returnTo`; `message` covers the page meanwhile. */
  restartStack: (returnTo: string, message: string) => Promise<void>;
};

export type BackupOutcome =
  | {
      ok: true;
      at: string;
      path: string;
      bytes: number;
      files: number;
      version: string | null;
    }
  | { ok: false; at: string; destination: string; reason: string };

export type BackupState = {
  dataDir: string;
  last: BackupOutcome | null;
  pending: { destination: string; requestedAt: string } | null;
  bytes: number;
};

/** What the restore route's check answers about a backup folder. */
export type BackupSummary = {
  path: string;
  createdAt: string | null;
  version: string | null;
  storesVersion: string | null;
  bytes: number;
  files: number;
  /** Whether its signing key is this desktop's. */
  sameKey: boolean;
};

export type RestoreOutcome =
  | {
      ok: true;
      at: string;
      source: string;
      backup: { createdAt: string | null; version: string | null };
      /** The folder that holds the data the restore replaced. */
      before: string;
      sameKey: boolean;
    }
  | { ok: false; at: string; source: string; code: string; reason: string };

/** A backup the restore route found in a folder the desktop backed up into. */
export type ListedBackup = {
  path: string;
  createdAt: string | null;
  version: string | null;
  bytes: number;
  /** A pre-restore folder in the data folder. */
  beforeRestore: boolean;
  /** Why it can't be restored, or null. */
  refusal: { code: string; reason: string } | null;
};

export type RestoreState = {
  last: RestoreOutcome | null;
  pending: { source: string; requestedAt: string } | null;
  /** Newest first. */
  backups: ListedBackup[];
};

export type BackupCall<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };

/**
 * The desktop shell's backup bridge, or undefined outside the desktop app:
 * a browser, a hosted Connect and a headless stack have none.
 */
export function desktopShell(
  scope: { phDesktop?: Partial<DesktopShell> } = globalThis as never,
): DesktopShell | undefined {
  const bridge = scope.phDesktop;
  if (
    typeof bridge?.pickBackupFolder !== "function" ||
    typeof bridge.restartStack !== "function"
  )
    return undefined;
  return bridge as DesktopShell;
}

async function call<T>(
  switchboardOrigin: string,
  route: "backup" | "restore",
  token: string,
  init: RequestInit,
  fetchFn: typeof fetch,
): Promise<BackupCall<T>> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetchFn(
      `${switchboardOrigin}/api/issueyard/bootstrap/${route}`,
      { ...init, headers },
    );
  } catch (error) {
    return { ok: false, code: "UNREACHABLE", message: String(error) };
  }
  const body = (await response.json().catch(() => undefined)) as
    | (T & { error?: { code?: string; message?: string } })
    | undefined;
  if (!response.ok || !body)
    return {
      ok: false,
      code: body?.error?.code ?? String(response.status),
      message: body?.error?.message ?? "",
    };
  return { ok: true, value: body };
}

/** The data folder, the last backup and a pending request. */
export function backupStatus(
  switchboardOrigin: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<BackupCall<BackupState>> {
  return call(switchboardOrigin, "backup", token, { method: "GET" }, fetchFn);
}

/** Asks for a backup into `destination` at the next start of the stack. */
export function requestBackup(
  switchboardOrigin: string,
  token: string,
  destination: string,
  fetchFn: typeof fetch = fetch,
): Promise<BackupCall<BackupState>> {
  return call(
    switchboardOrigin,
    "backup",
    token,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination }),
    },
    fetchFn,
  );
}

/** The last restore, a pending request and the backups the route finds. */
export function restoreStatus(
  switchboardOrigin: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<BackupCall<RestoreState>> {
  return call(switchboardOrigin, "restore", token, { method: "GET" }, fetchFn);
}

/**
 * Checks the backup in `source`, and with `check` false also asks for its
 * restore at the next start of the stack.
 */
export function requestRestore(
  switchboardOrigin: string,
  token: string,
  source: string,
  check: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<BackupCall<{ backup: BackupSummary }>> {
  return call(
    switchboardOrigin,
    "restore",
    token,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(check ? { source, check } : { source }),
    },
    fetchFn,
  );
}

type Closable = { close?: () => Promise<unknown> } | undefined;

/** Connect's reactor in this window, as `getPHStore()` holds it. */
export type WindowReactor =
  | { kind: "worker"; adminClient: { clearStorage: () => Promise<void> } }
  | {
      kind: "browser";
      reactorModule?: { groupCommitStorage?: Closable; pg?: Closable };
    };

/**
 * Discards Connect's copy of the documents in this window, as Connect's own
 * Clear storage does, so that after a restore the window loads what the
 * restored Switchboard holds instead of sending back what it synced after
 * the backup (15 "What the window shows"). The Renown keys stay. A window
 * without a reactor of its own, the desktop's (02 "Read path"), holds no
 * copy, so nothing is cleared.
 */
export async function clearWindowStore(
  reactor: WindowReactor | undefined,
  idb: Pick<IDBFactory, "databases" | "deleteDatabase"> = indexedDB,
): Promise<void> {
  if (!reactor) return;
  if (reactor.kind === "worker") {
    await reactor.adminClient.clearStorage();
    return;
  }
  const storage =
    reactor.reactorModule?.groupCommitStorage ?? reactor.reactorModule?.pg;
  await storage?.close?.().catch(() => undefined);
  const names = (await idb.databases())
    .map((database) => database.name)
    .filter(
      (name): name is string =>
        !!name &&
        !name.startsWith("ph-pglite-backup::") &&
        /pglite|reactor/i.test(name),
    );
  await Promise.all(
    names.map(
      (name) =>
        new Promise<void>((resolve) => {
          const request = idb.deleteDatabase(name);
          request.onsuccess =
            request.onerror =
            request.onblocked =
              () => resolve();
        }),
    ),
  );
}
