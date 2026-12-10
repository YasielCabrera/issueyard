import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { installOwner } from "./bootstrap-claim.js";

/**
 * What a backup copies, relative to `${userData}/.ph`. The same list as
 * `BACKUP_ITEMS` in `hosts/desktop/plugins/backup.js`, which makes the copy
 * and which a subgraph may not import; the backup test holds them equal.
 */
export const BACKUP_ITEMS = [
  "reactor-storage",
  "read-storage",
  "attachments",
  ".keypair.json",
  ".renown.json",
  "issueyard/install.json",
  "issueyard/version.json",
  "issueyard/kept-credentials.json",
];

const SPACE_MARGIN = 1.1;
const REQUEST_FILE = "backup-request.json";
const OUTCOME_FILE = "last-backup.json";
/** The folders the route accepted for a backup, which the restore lists. */
export const PLACES_FILE = "backup-places.json";

export type BackupRequest = {
  destination: string;
  requestedAt: string;
  by: string;
};

/** `last-backup.json`, which the bootstrap plugin writes after a backup. */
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

/** What `GET /api/issueyard/bootstrap/backup` answers. */
export type BackupState = {
  /** The user data dir, the folder that holds `.ph`. */
  dataDir: string;
  last: BackupOutcome | null;
  pending: Omit<BackupRequest, "by"> | null;
  /** The size of what a backup would copy now, in bytes. */
  bytes: number;
};

export type BackupRouteDeps = {
  /** `${userData}/.ph/issueyard`. */
  dir: string;
  allowedOrigin: string;
  now: () => Date;
  warn: (line: string) => void;
};

type Caller = { address: string } | undefined;

function sizeOf(target: string): number {
  const stat = lstatSync(target);
  if (!stat.isDirectory()) return stat.size;
  let bytes = 0;
  for (const name of readdirSync(target))
    bytes += sizeOf(path.join(target, name));
  return bytes;
}

/** The size of the items a backup of `phDir` copies. */
export function backupBytes(phDir: string): number {
  let bytes = 0;
  for (const item of BACKUP_ITEMS) {
    const source = path.join(phDir, item);
    if (existsSync(source)) bytes += sizeOf(source);
  }
  return bytes;
}

/** Why `destination` can't take a backup of `phDir`, or null (spec 15 "Where it goes"). */
export function destinationProblem(
  destination: unknown,
  phDir: string,
  bytes: number,
): string | null {
  if (typeof destination !== "string" || !path.isAbsolute(destination))
    return "The folder must be a full path.";
  if (!existsSync(destination) || !statSync(destination).isDirectory())
    return "The folder doesn't exist.";
  const real = realpathSync(destination);
  const data = existsSync(phDir) ? realpathSync(phDir) : path.resolve(phDir);
  if (real === data || real.startsWith(data + path.sep))
    return "The folder is inside the app's data folder. Pick one outside it, on another disk if you can.";
  const probe = path.join(real, `.issueyard-backup-probe-${process.pid}`);
  try {
    writeFileSync(probe, "");
  } catch {
    return "The app can't write to the folder.";
  } finally {
    rmSync(probe, { force: true });
  }
  const { bavail, bsize } = statfsSync(real);
  if (bavail * bsize < bytes * SPACE_MARGIN)
    return "The folder's disk doesn't have room for the backup.";
  return null;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function backupState(dir: string): BackupState {
  const pending = readJson<BackupRequest>(path.join(dir, REQUEST_FILE));
  return {
    dataDir: path.dirname(path.dirname(dir)),
    last: readJson<BackupOutcome>(path.join(dir, OUTCOME_FILE)),
    pending: pending
      ? { destination: pending.destination, requestedAt: pending.requestedAt }
      : null,
    bytes: backupBytes(path.dirname(dir)),
  };
}

function writeRecord(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, name);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

/**
 * Writes the request the bootstrap plugin acts on at the next start, and
 * adds its folder to the places the restore lists backups from.
 */
export function requestBackup(dir: string, request: BackupRequest): void {
  const places = readJson<unknown>(path.join(dir, PLACES_FILE));
  const known: unknown[] = Array.isArray(places) ? places : [];
  if (!known.includes(request.destination))
    writeRecord(dir, PLACES_FILE, [...known, request.destination]);
  writeRecord(dir, REQUEST_FILE, request);
}

function errorResponse(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

function logLine(event: string, fields: Record<string, unknown>) {
  return JSON.stringify({
    ts: new Date().toISOString(),
    level: "warn",
    component: "backup",
    event,
    ...fields,
  });
}

/**
 * `GET` and `POST /api/issueyard/bootstrap/backup` (spec 15 "Desktop
 * backup"). Only the install's owner may call them, from the Connect origin.
 * `GET` answers the data folder, the last backup and a pending request.
 * `POST {destination}` checks the folder and writes the request; the shell's
 * restart makes the backup.
 */
export function handleBackup(
  action: "status" | "request",
  origin: string | null,
  caller: Caller,
  body: unknown,
  deps: BackupRouteDeps,
): Response {
  if (!caller) return errorResponse(401, "UNAUTHENTICATED", "Sign in first.");
  if (origin !== null && origin !== deps.allowedOrigin) {
    deps.warn(logLine("backup_refused_origin", { origin }));
    return errorResponse(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This origin may not call the local Switchboard.",
    );
  }
  const owner = installOwner(deps.dir);
  if (!owner)
    return errorResponse(409, "NOT_CLAIMED", "Claim this install first.");
  const actor = caller.address.toLowerCase();
  if (owner !== actor) {
    deps.warn(logLine("backup_refused_caller", {}));
    return errorResponse(
      403,
      "NOT_OWNER",
      "Only the install's owner may back it up.",
    );
  }
  if (action === "status") return Response.json(backupState(deps.dir));

  const phDir = path.dirname(deps.dir);
  const destination =
    typeof body === "object" && body !== null
      ? (body as { destination?: unknown }).destination
      : undefined;
  const problem = destinationProblem(destination, phDir, backupBytes(phDir));
  if (problem) return errorResponse(400, "BACKUP_DESTINATION_INVALID", problem);
  const request: BackupRequest = {
    destination: destination as string,
    requestedAt: deps.now().toISOString(),
    by: owner,
  };
  requestBackup(deps.dir, request);
  return Response.json(backupState(deps.dir), { status: 202 });
}
