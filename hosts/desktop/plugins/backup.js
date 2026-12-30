// @ts-check
// The desktop backup's copy (spec 15 "Desktop backup"). The issueyard
// subgraph's route checks a folder and writes the request; at the next start
// the bootstrap plugin calls `runRequestedBackup` before any store opens, so
// both PGlite stores are copied closed, from one point in time.
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/**
 * What a backup copies, relative to `${userData}/.ph`, and nothing else.
 * `subgraphs/issueyard/desktop-backup.ts` sizes the same list for its
 * free-space check; the backup test holds the two equal.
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

/** @param {string} root @param {string} file */
export function fileDigest(root, file) {
  const target = path.join(root, file);
  const info = lstatSync(target);
  if (!info.isFile())
    throw new Error("Cannot verify a link or special file in this backup.");
  // Database segments and attachments can be larger than the desktop heap.
  const buffer = Buffer.allocUnsafe(Math.min(info.size, 1024 * 1024));
  const hash = createHash("sha256");
  const fd = openSync(target, "r");
  try {
    let bytes;
    while ((bytes = readSync(fd, buffer)) > 0) {
      hash.update(buffer.subarray(0, bytes));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

/**
 * @param {string} copy
 * @param {Map<string, number>} files
 * @param {Record<string, string> | undefined} expected
 */
export function matchesDigests(copy, files, expected) {
  if (!expected || Object.keys(expected).length !== files.size) return false;
  for (const file of files.keys()) {
    if (fileDigest(copy, file) !== expected[file.split(path.sep).join("/")])
      return false;
  }
  return true;
}

/** The version of `backup.json`'s shape. */
export const BACKUP_FORMAT = 1;

/** Free space a destination needs beyond the items' size. */
export const SPACE_MARGIN = 1.1;

export const REQUEST_FILE = "backup-request.json";
export const OUTCOME_FILE = "last-backup.json";

/**
 * @typedef {object} BackupRequest
 * @property {string} destination An absolute path to an existing folder.
 * @property {string} requestedAt
 * @property {string} by The install owner who asked.
 */

/**
 * @typedef {{ ok: true, at: string, path: string, bytes: number, files: number, version: string | null }
 *   | { ok: false, at: string, destination: string, reason: string }} BackupOutcome
 */

/**
 * @typedef {object} PluginLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} warn
 */

/**
 * The structured log of the plugin `component`.
 * @param {string} component
 */
export function logFor(component) {
  /**
   * @param {PluginLogger} logger
   * @param {"info" | "warn"} level
   * @param {string} event
   * @param {Record<string, unknown>} fields
   */
  return (logger, level, event, fields) => {
    logger[level](
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        component,
        event,
        ...fields,
      }),
    );
  };
}
const log = logFor("backup");

/** `<yyyymmdd>-<hhmmss>`, in UTC. */
export function timeStamp(/** @type {Date} */ now) {
  return now.toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "-");
}

/** `issueyard-backup-<yyyymmdd>-<hhmmss>`, in UTC. */
export function backupName(/** @type {Date} */ now) {
  return `issueyard-backup-${timeStamp(now)}`;
}

/**
 * The files under `root`, as paths relative to it, with their sizes.
 * Symbolic links are listed, not followed.
 * @param {string} root
 * @returns {Map<string, number>}
 */
export function filesUnder(root) {
  /** @type {Map<string, number>} */
  const files = new Map();
  const visit = (/** @type {string} */ relative) => {
    const full = path.join(root, relative);
    const stat = lstatSync(full);
    if (stat.isDirectory()) {
      for (const name of readdirSync(full)) visit(path.join(relative, name));
    } else {
      files.set(relative, stat.size);
    }
  };
  if (existsSync(root)) visit("");
  return files;
}

/**
 * The items of `phDir` that exist, with every file and its size.
 * @param {string} phDir
 */
export function backupSources(phDir) {
  const items = BACKUP_ITEMS.filter((item) =>
    existsSync(path.join(phDir, item)),
  );
  /** @type {Map<string, number>} */
  const files = new Map();
  for (const item of items) {
    const source = path.join(phDir, item);
    if (lstatSync(source).isSymbolicLink())
      throw new Error("Cannot back up a linked data folder.");
    if (statSync(source).isDirectory()) {
      for (const [file, size] of filesUnder(source))
        files.set(path.join(item, file), size);
    } else {
      files.set(item, statSync(source).size);
    }
  }
  let bytes = 0;
  for (const size of files.values()) bytes += size;
  return { items, files, bytes };
}

/**
 * Why `destination` can't take a backup of `phDir` of `bytes`, or null.
 * @param {string} destination
 * @param {string} phDir
 * @param {number} bytes
 * @returns {string | null}
 */
export function destinationProblem(destination, phDir, bytes) {
  if (!path.isAbsolute(destination)) return "The folder must be a full path.";
  if (!existsSync(destination) || !statSync(destination).isDirectory())
    return "The folder doesn't exist.";
  const real = realpathSync(destination);
  const data = existsSync(phDir) ? realpathSync(phDir) : path.resolve(phDir);
  if (real === data || real.startsWith(data + path.sep))
    return "The folder is inside the app's data folder. Pick one outside it, on another disk if you can.";
  const { bavail, bsize } = statfsSync(real);
  if (bavail * bsize < bytes * SPACE_MARGIN)
    return "The folder's disk doesn't have room for the backup.";
  return null;
}

/**
 * Makes owner-only every folder (0700) and file (0600) under `root`. Windows
 * ignores the modes.
 * @param {string} root
 */
function restrict(root) {
  const stat = lstatSync(root);
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    chmodSync(root, 0o700);
    for (const name of readdirSync(root)) restrict(path.join(root, name));
  } else {
    chmodSync(root, 0o600);
  }
}

/**
 * Writes `value` as JSON readable by its owner only, through a rename so a
 * crash never leaves half a file.
 * @param {string} file
 * @param {unknown} value
 */
export function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

/** @param {{ version: string | null, storesVersion: string | null }} input */
function restoreText({ version, storesVersion }) {
  const release = storesVersion ?? version ?? "the release that made it";
  return `Issueyard desktop backup

This folder holds a copy of the app's data folder (.ph), taken with the app's
stores closed. It holds the app's signing key: keep it as private as the
app's own folder. It doesn't hold the GitHub token key, which stays in this
computer's keychain: restored elsewhere, GitHub is connected again.

Restore it in the app: Settings > Account > About lists the backups in the
folders it backed up into, each with Restore. For a backup it doesn't list,
such as one you moved, press Restore from a folder... and pick this folder.
If the app doesn't start, or the backup is of another person's desktop,
restore it by hand.

Restore by hand (docs/specs/15-deployment-and-operations.md, "Desktop backup"):

1. Quit Issueyard from the tray menu. Closing the window keeps it running.
2. Settings > Account > About shows the data folder. In it, rename .ph to
   .ph-before-restore, and keep it until the restored app works.
3. Copy this backup's .ph folder into the data folder. It is hidden on macOS
   and Linux, so use a terminal:
     cp -Rp "<this folder>/.ph" "<data folder>/"
   On Windows:
     robocopy "<this folder>\\.ph" "<data folder>\\.ph" /E
4. Start Issueyard ${release} or newer.
5. On another computer or in another folder, connect each GitHub connection
   again in the workspace's GitHub settings. On the same computer and in the
   same folder, GitHub keeps working.

Start only one desktop from one backup: two would sign as one bot.
`;
}

/**
 * Writes `backup.json` and `RESTORE.txt` into `folder`, whose `.ph` holds
 * `sources`.
 * @param {string} folder
 * @param {ReturnType<typeof backupSources>} sources
 * @param {{ now: Date, version: string | null, storesVersion: string | null }} made
 */
export function writeBackupRecords(
  folder,
  sources,
  { now, version, storesVersion },
) {
  writeJson(path.join(folder, "backup.json"), {
    format: BACKUP_FORMAT,
    app: "issueyard",
    createdAt: now.toISOString(),
    version,
    storesVersion,
    bytes: sources.bytes,
    files: sources.files.size,
    items: sources.items,
    // An additive field. Earlier readers can still restore format 1.
    sha256: Object.fromEntries(
      [...sources.files.keys()].map((file) => [
        file.split(path.sep).join("/"),
        fileDigest(path.join(folder, ".ph"), file),
      ]),
    ),
  });
  writeFileSync(
    path.join(folder, "RESTORE.txt"),
    restoreText({ version, storesVersion }),
    { mode: 0o600 },
  );
}

/**
 * Copies the items of `sources` from `from` into `to`, and checks every file
 * against its source's size and digest.
 * @param {string} from
 * @param {string} to
 * @param {ReturnType<typeof backupSources>} sources
 * @param {string} noun What the error calls the source.
 */
export function copyItems(from, to, sources, noun) {
  for (const item of sources.items) {
    const target = path.join(to, item);
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    cpSync(path.join(from, item), target, {
      recursive: true,
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
    });
  }
  const copied = filesUnder(to);
  for (const [file, size] of sources.files) {
    if (
      copied.get(file) !== size ||
      fileDigest(from, file) !== fileDigest(to, file)
    )
      throw new Error(`The copy of ${file} doesn't match the ${noun}.`);
  }
}

/**
 * Copies the items of `phDir` into a new folder in `destination`, through a
 * `.partial` folder renamed when every file is there at its source's size.
 * Reads `phDir` only. The stores must be closed.
 * @param {{ phDir: string, destination: string, now: Date, version: string | null, storesVersion: string | null }} input
 */
export function makeBackup({
  phDir,
  destination,
  now,
  version,
  storesVersion,
}) {
  const sources = backupSources(phDir);
  const problem = destinationProblem(destination, phDir, sources.bytes);
  if (problem) throw new Error(problem);

  const name = backupName(now);
  let target = path.join(destination, name);
  for (let n = 2; existsSync(target); n++) {
    target = path.join(destination, `${name}-${n}`);
  }
  const partial = `${target}.partial`;
  rmSync(partial, { recursive: true, force: true });
  const copyRoot = path.join(partial, ".ph");
  mkdirSync(copyRoot, { recursive: true, mode: 0o700 });
  try {
    copyItems(phDir, copyRoot, sources, "original");
    writeBackupRecords(partial, sources, { now, version, storesVersion });
    restrict(partial);
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  return { path: target, bytes: sources.bytes, files: sources.files.size };
}

/**
 * At a start, before any store opens: makes the backup a request asks for,
 * once. The request goes first, so a start that dies in the copy doesn't
 * try again at every start. Never throws: a failed backup doesn't stop the
 * app.
 * @param {{ dir: string, now: Date, version: string | null, logger: PluginLogger }} input
 *   `dir` is `${userData}/.ph/issueyard`.
 * @returns {BackupOutcome | null}
 */
export function runRequestedBackup({ dir, now, version, logger }) {
  const requestFile = path.join(dir, REQUEST_FILE);
  if (!existsSync(requestFile)) return null;
  /** @type {BackupOutcome} */
  let outcome;
  let destination = "";
  try {
    /** @type {BackupRequest} */
    const request = JSON.parse(readFileSync(requestFile, "utf8"));
    destination = String(request.destination ?? "");
    rmSync(requestFile, { force: true });
    const storesVersion = readStoresVersion(dir);
    const made = makeBackup({
      phDir: path.dirname(dir),
      destination,
      now,
      version,
      storesVersion,
    });
    outcome = { ok: true, at: now.toISOString(), version, ...made };
    log(logger, "info", "backup_made", {
      bytes: made.bytes,
      files: made.files,
    });
  } catch (error) {
    rmSync(requestFile, { force: true });
    const reason = error instanceof Error ? error.message : String(error);
    outcome = { ok: false, at: now.toISOString(), destination, reason };
    log(logger, "warn", "backup_failed", {
      error: { code: "BACKUP_FAILED", message: reason },
    });
  }
  try {
    writeJson(path.join(dir, OUTCOME_FILE), outcome);
  } catch (error) {
    log(logger, "warn", "backup_outcome_unrecorded", {
      error: { code: "BACKUP_FAILED", message: String(error) },
    });
  }
  return outcome;
}

/** @param {string} dir */
export function readStoresVersion(dir) {
  try {
    const record = JSON.parse(
      readFileSync(path.join(dir, "version.json"), "utf8"),
    );
    return typeof record.version === "string" ? record.version : null;
  } catch {
    return null;
  }
}
