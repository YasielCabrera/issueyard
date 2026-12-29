import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { compareVersions } from "../../packages/agent-client/src/version.js";
import { installOwner } from "./bootstrap-claim.js";
import { BACKUP_ITEMS, PLACES_FILE } from "./desktop-backup.js";

/**
 * What a backup must hold, relative to its `.ph`. The same list as
 * `REQUIRED_ITEMS` in `hosts/desktop/plugins/restore.js`, which makes the
 * restore and which a subgraph may not import; the restore test holds the
 * two checks equal.
 */
export const REQUIRED_ITEMS = [
  "reactor-storage",
  "read-storage",
  ".keypair.json",
  "issueyard/install.json",
];

const BACKUP_FORMAT = 1;
const SPACE_MARGIN = 1.1;
const REQUEST_FILE = "restore-request.json";
const OUTCOME_FILE = "last-restore.json";

export type RefusalCode =
  | "BACKUP_NOT_FOUND"
  | "BACKUP_FORMAT_UNKNOWN"
  | "BACKUP_INCOMPLETE"
  | "BACKUP_TOO_NEW"
  | "BACKUP_OTHER_OWNER"
  | "RESTORE_NO_SPACE";

/** What a restore would put back, as the route's check answers it. */
export type BackupSummary = {
  path: string;
  createdAt: string | null;
  version: string | null;
  storesVersion: string | null;
  bytes: number;
  files: number;
  /** Whether its host keypair is this desktop's. */
  sameKey: boolean;
};

export type BackupCheck =
  | { ok: true; backup: BackupSummary }
  | { ok: false; code: RefusalCode; reason: string };

export type RestoreRequest = {
  source: string;
  requestedAt: string;
  by: string;
};

/** `last-restore.json`, which the bootstrap plugin writes after a restore. */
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

/** The last restore and a pending request. */
export type RestoreState = {
  last: RestoreOutcome | null;
  pending: Omit<RestoreRequest, "by"> | null;
};

/** A backup About lists (spec 15 "The backups About lists"). */
export type ListedBackup = {
  path: string;
  createdAt: string | null;
  version: string | null;
  /** As `backup.json` records it; the restore's check counts it. */
  bytes: number;
  /** A pre-restore folder in the data folder. */
  beforeRestore: boolean;
  /** Why it can't be restored, or null. */
  refusal: { code: RefusalCode; reason: string } | null;
};

/** What `GET /api/issueyard/bootstrap/restore` answers. */
export type RestoreStatus = RestoreState & { backups: ListedBackup[] };

export type RestoreRouteDeps = {
  /** `${userData}/.ph/issueyard`. */
  dir: string;
  allowedOrigin: string;
  /** The running release. */
  version: string;
  now: () => Date;
  warn: (line: string) => void;
};

type Caller = { address: string } | undefined;

type Manifest = {
  app?: unknown;
  format?: unknown;
  createdAt?: string | null;
  version?: string | null;
  storesVersion?: string | null;
  bytes?: unknown;
  files?: unknown;
  items?: unknown;
  sha256?: Record<string, string>;
};

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

// A single store segment or attachment may be bigger than a Node buffer.
function digest(target: string, size: number) {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(Math.min(size, 1024 * 1024));
  const file = openSync(target, "r");
  try {
    let bytes;
    while ((bytes = readSync(file, buffer)) > 0)
      hash.update(buffer.subarray(0, bytes));
    return hash.digest("hex");
  } finally {
    closeSync(file);
  }
}

function count(
  target: string,
  root: string,
  digests?: Record<string, string>,
): { files: number; bytes: number } {
  const stat = lstatSync(target);
  if (stat.isSymbolicLink()) throw new Error("Unexpected link");
  if (!stat.isDirectory() && digests !== undefined) {
    const file = path.relative(root, target).split(path.sep).join("/");
    if (!stat.isFile() || digests[file] !== digest(target, stat.size))
      throw new Error("Backup mismatch");
  }
  if (!stat.isDirectory()) return { files: 1, bytes: stat.size };
  const total = { files: 0, bytes: 0 };
  for (const name of readdirSync(target)) {
    const inner = count(path.join(target, name), root, digests);
    total.files += inner.files;
    total.bytes += inner.bytes;
  }
  return total;
}

function publicKeyOf(file: string): string | null {
  const key = readJson<{ keyPair?: { publicKey?: { x: string; y: string } } }>(
    file,
  )?.keyPair?.publicKey;
  return key ? `${key.x}.${key.y}` : null;
}

function isNewer(made: string, running: string): boolean {
  try {
    return compareVersions(made, running) > 0;
  } catch {
    return false;
  }
}

/**
 * Whether the backup in `source` may replace the data of `phDir` (spec 15
 * "What a restore checks"). The start checks it again. `quick` leaves out the
 * checks that read the whole copy, the size count and the free space, for
 * the list of backups.
 */
export function checkBackup(input: {
  source: unknown;
  phDir: string;
  running: string | null;
  owner: string | null;
  quick?: boolean;
}): BackupCheck {
  const { source, phDir, running, owner, quick = false } = input;
  const refuse = (code: RefusalCode, reason: string): BackupCheck => ({
    ok: false,
    code,
    reason,
  });
  if (
    typeof source !== "string" ||
    !path.isAbsolute(source) ||
    !existsSync(source) ||
    !statSync(source).isDirectory()
  )
    return refuse("BACKUP_NOT_FOUND", "The folder must be a full path.");
  const manifest = readJson<Manifest>(path.join(source, "backup.json"));
  if (!manifest || manifest.app !== "issueyard")
    return refuse(
      "BACKUP_NOT_FOUND",
      "The folder has no backup.json from Issueyard. Pick the issueyard-backup folder itself.",
    );
  if (manifest.format !== BACKUP_FORMAT)
    return refuse(
      "BACKUP_FORMAT_UNKNOWN",
      `This release reads backups of format ${BACKUP_FORMAT}, and the backup is of format ${String(manifest.format)}.`,
    );
  const copy = path.join(source, ".ph");
  const listed: unknown[] = Array.isArray(manifest.items)
    ? (manifest.items as unknown[])
    : [];
  const missing = [...new Set([...REQUIRED_ITEMS, ...listed])].filter(
    (item) => !existsSync(path.join(copy, String(item))),
  );
  if (missing.length > 0)
    return refuse(
      "BACKUP_INCOMPLETE",
      `The backup lacks ${missing.join(", ")}.`,
    );
  const total = quick
    ? { files: Number(manifest.files), bytes: Number(manifest.bytes) }
    : { files: 0, bytes: 0 };
  try {
    if (
      !quick &&
      manifest.sha256 !== undefined &&
      Object.keys(manifest.sha256).length !== manifest.files
    )
      return refuse(
        "BACKUP_INCOMPLETE",
        "The backup file checksums do not match.",
      );
    for (const item of quick ? [] : BACKUP_ITEMS) {
      if (!existsSync(path.join(copy, item))) continue;
      const inner = count(path.join(copy, item), copy, manifest.sha256);
      total.files += inner.files;
      total.bytes += inner.bytes;
    }
  } catch {
    return refuse("BACKUP_INCOMPLETE", "A backup file could not be verified.");
  }
  if (total.files !== manifest.files || total.bytes !== manifest.bytes)
    return refuse(
      "BACKUP_INCOMPLETE",
      `The backup holds ${total.files} files of ${total.bytes} bytes, and backup.json records ${String(manifest.files)} files of ${String(manifest.bytes)} bytes.`,
    );
  const made = manifest.storesVersion ?? manifest.version;
  if (running && typeof made === "string" && isNewer(made, running))
    return refuse(
      "BACKUP_TOO_NEW",
      `Issueyard ${made} made the backup's stores, and this is ${running}. Restore it with ${made} or newer.`,
    );
  const address = readJson<{ address?: unknown }>(
    path.join(copy, "issueyard", "install.json"),
  )?.address;
  if (typeof address !== "string" || address.toLowerCase() !== owner)
    return refuse(
      "BACKUP_OTHER_OWNER",
      "The backup is of another account's desktop. Only that account can restore it.",
    );
  const { bavail, bsize } = quick
    ? { bavail: Infinity, bsize: 1 }
    : statfsSync(path.dirname(phDir));
  if (bavail * bsize < total.bytes * SPACE_MARGIN)
    return refuse(
      "RESTORE_NO_SPACE",
      "The data folder's disk doesn't have room for the backup.",
    );
  const key = publicKeyOf(path.join(copy, ".keypair.json"));
  return {
    ok: true,
    backup: {
      path: source,
      createdAt: manifest.createdAt ?? null,
      version: manifest.version ?? null,
      storesVersion: manifest.storesVersion ?? null,
      bytes: total.bytes,
      files: total.files,
      sameKey:
        key !== null && key === publicKeyOf(path.join(phDir, ".keypair.json")),
    },
  };
}

export function restoreState(dir: string): RestoreState {
  const pending = readJson<RestoreRequest>(path.join(dir, REQUEST_FILE));
  return {
    last: readJson<RestoreOutcome>(path.join(dir, OUTCOME_FILE)),
    pending: pending
      ? { source: pending.source, requestedAt: pending.requestedAt }
      : null,
  };
}

/**
 * The folders that may hold backups: the ones the backup route accepted, the
 * last backup's, and the data folder, which holds the pre-restore folders.
 */
function backupPlaces(dir: string): string[] {
  const places = readJson<unknown>(path.join(dir, PLACES_FILE));
  const accepted: unknown[] = Array.isArray(places) ? places : [];
  const last = readJson<{ ok?: unknown; path?: unknown }>(
    path.join(dir, "last-backup.json"),
  );
  return [
    ...accepted,
    ...(last?.ok === true && typeof last.path === "string"
      ? [path.dirname(last.path)]
      : []),
    path.dirname(path.dirname(dir)),
  ].filter((place): place is string => typeof place === "string");
}

/**
 * Every folder directly inside a backup place that holds a `backup.json`
 * from Issueyard, newest first, with what the quick check finds (spec 15
 * "The backups About lists").
 */
export function listBackups(input: {
  dir: string;
  running: string | null;
  owner: string | null;
}): ListedBackup[] {
  const phDir = path.dirname(input.dir);
  const dataDir = path.dirname(phDir);
  const found = new Map<string, ListedBackup>();
  for (const place of backupPlaces(input.dir)) {
    let entries;
    try {
      entries = readdirSync(place, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.endsWith(".partial")) continue;
      const folder = path.resolve(place, entry.name);
      if (found.has(folder)) continue;
      const manifest = readJson<Manifest>(path.join(folder, "backup.json"));
      if (manifest?.app !== "issueyard") continue;
      const checked = checkBackup({
        source: folder,
        phDir,
        running: input.running,
        owner: input.owner,
        quick: true,
      });
      found.set(folder, {
        path: folder,
        createdAt:
          typeof manifest.createdAt === "string" ? manifest.createdAt : null,
        version: typeof manifest.version === "string" ? manifest.version : null,
        bytes: typeof manifest.bytes === "number" ? manifest.bytes : 0,
        beforeRestore: path.dirname(folder) === path.resolve(dataDir),
        refusal: checked.ok
          ? null
          : { code: checked.code, reason: checked.reason },
      });
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
      a.path.localeCompare(b.path),
  );
}

/** Writes the request the bootstrap plugin acts on at the next start. */
export function requestRestore(dir: string, request: RestoreRequest): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, REQUEST_FILE);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(request, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

function errorResponse(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

function logLine(event: string, fields: Record<string, unknown>) {
  return JSON.stringify({
    ts: new Date().toISOString(),
    level: "warn",
    component: "restore",
    event,
    ...fields,
  });
}

/**
 * `GET` and `POST /api/issueyard/bootstrap/restore` (spec 15 "Desktop
 * backup"). Only the install's owner may call them, from the Connect origin.
 * `GET` answers the last restore, a pending request and the backups it
 * finds. `POST {source,
 * check: true}` checks a backup folder and answers what it holds; `POST
 * {source}` checks it again and writes the request; the shell's restart
 * makes the restore.
 */
export function handleRestore(
  action: "status" | "request",
  origin: string | null,
  caller: Caller,
  body: unknown,
  deps: RestoreRouteDeps,
): Response {
  if (!caller) return errorResponse(401, "UNAUTHENTICATED", "Sign in first.");
  if (origin !== null && origin !== deps.allowedOrigin) {
    deps.warn(logLine("restore_refused_origin", { origin }));
    return errorResponse(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This origin may not call the local Switchboard.",
    );
  }
  const owner = installOwner(deps.dir);
  if (!owner)
    return errorResponse(409, "NOT_CLAIMED", "Claim this install first.");
  if (owner !== caller.address.toLowerCase()) {
    deps.warn(logLine("restore_refused_caller", {}));
    return errorResponse(
      403,
      "NOT_OWNER",
      "Only the install's owner may restore it.",
    );
  }
  if (action === "status") {
    const status: RestoreStatus = {
      ...restoreState(deps.dir),
      backups: listBackups({ dir: deps.dir, running: deps.version, owner }),
    };
    return Response.json(status);
  }

  const { source, check } =
    typeof body === "object" && body !== null
      ? (body as { source?: unknown; check?: unknown })
      : {};
  const checked = checkBackup({
    source,
    phDir: path.dirname(deps.dir),
    running: deps.version,
    owner,
  });
  if (!checked.ok) return errorResponse(400, checked.code, checked.reason);
  if (check === true) return Response.json({ backup: checked.backup });
  requestRestore(deps.dir, {
    source: checked.backup.path,
    requestedAt: deps.now().toISOString(),
    by: owner,
  });
  return Response.json(
    { backup: checked.backup, ...restoreState(deps.dir) },
    { status: 202 },
  );
}
