/**
 * The desktop backup (15 "Desktop backup"): the shell's half through
 * `window.phDesktop`, and the local Switchboard's half through
 * `/api/issueyard/bootstrap/backup`.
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
  token: string,
  init: RequestInit,
  fetchFn: typeof fetch,
): Promise<BackupCall<T>> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetchFn(
      `${switchboardOrigin}/api/issueyard/bootstrap/backup`,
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
  return call(switchboardOrigin, token, { method: "GET" }, fetchFn);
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
    token,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination }),
    },
    fetchFn,
  );
}
