// @ts-check
// The desktop restore (spec 15 "Desktop backup"). The issueyard subgraph's
// route checks a backup folder and writes the request; at the next start the
// bootstrap plugin calls `runRequestedRestore` when the runner loads it,
// before the Switchboard reads the host keypair and before any store opens.
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  BACKUP_FORMAT,
  BACKUP_ITEMS,
  backupSources,
  filesUnder,
  fileDigest,
  matchesDigests,
  readStoresVersion,
  SPACE_MARGIN,
  timeStamp,
  writeBackupRecords,
} from "./backup.js";
import { isLowerVersion } from "./bootstrap.js";

/**
 * What a backup must hold to start a desktop, relative to its `.ph`. The
 * route's `checkBackup` in `subgraphs/issueyard/desktop-restore.ts` keeps the
 * same list; the restore test holds the two checks equal.
 */
export const REQUIRED_ITEMS = [
  "reactor-storage",
  "read-storage",
  ".keypair.json",
  "issueyard/install.json",
];

/**
 * What a restore moves out of `.ph`: the backup's items, and the pre-update
 * copy of the stores it replaces.
 */
const ASIDE_ITEMS = [...BACKUP_ITEMS, "issueyard/previous"];

export const REQUEST_FILE = "restore-request.json";
export const JOURNAL_FILE = "restore-journal.json";
export const OUTCOME_FILE = "last-restore.json";

/**
 * @typedef {object} BackupSummary
 * @property {string} path
 * @property {string | null} createdAt
 * @property {string | null} version
 * @property {string | null} storesVersion
 * @property {number} bytes
 * @property {number} files
 * @property {boolean} sameKey Whether its host keypair is this desktop's.
 */

/**
 * @typedef {"BACKUP_NOT_FOUND" | "BACKUP_FORMAT_UNKNOWN" | "BACKUP_INCOMPLETE" | "BACKUP_TOO_NEW" | "BACKUP_OTHER_OWNER" | "RESTORE_NO_SPACE"} RefusalCode
 */

/**
 * @typedef {{ ok: true, backup: BackupSummary }
 *   | { ok: false, code: RefusalCode, reason: string }} BackupCheck
 */

/**
 * `before` and `incoming` are folder names in the data folder. `live` lists
 * the items `.ph` held when the restore began.
 * @typedef {object} RestoreJournal
 * @property {"aside" | "in" | "done" | "undo"} phase
 * @property {string} source
 * @property {BackupSummary} backup
 * @property {string} incoming
 * @property {string} before
 * @property {string[]} live
 * @property {string} [reason]
 */

/**
 * @typedef {{ ok: true, at: string, source: string, backup: { createdAt: string | null, version: string | null }, before: string, sameKey: boolean }
 *   | { ok: false, at: string, source: string, code: string, reason: string }} RestoreOutcome
 */

/**
 * @typedef {object} RestoreLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} warn
 */

/** @param {string} file */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** @param {string} file */
function publicKeyOf(file) {
  const key = readJson(file)?.keyPair?.publicKey;
  return key ? `${key.x}.${key.y}` : null;
}

/** @param {string} target */
function isDirectory(target) {
  return existsSync(target) && statSync(target).isDirectory();
}

/**
 * Whether the backup in `source` may replace the data of `phDir`, checked
 * by the route before it writes the request and again at the start.
 * @param {{ source: unknown, phDir: string, running: string | null, owner: string | null }} input
 * @returns {BackupCheck}
 */
export function checkBackup({ source, phDir, running, owner }) {
  /** @type {(code: RefusalCode, reason: string) => BackupCheck} */
  const refuse = (code, reason) => ({ ok: false, code, reason });
  if (
    typeof source !== "string" ||
    !path.isAbsolute(source) ||
    !isDirectory(source)
  )
    return refuse("BACKUP_NOT_FOUND", "The folder must be a full path.");
  const manifest = readJson(path.join(source, "backup.json"));
  if (manifest?.app !== "issueyard")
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
  const listed = Array.isArray(manifest.items) ? manifest.items : [];
  const missing = [...new Set([...REQUIRED_ITEMS, ...listed])].filter(
    (item) => !existsSync(path.join(copy, String(item))),
  );
  if (missing.length > 0)
    return refuse(
      "BACKUP_INCOMPLETE",
      `The backup lacks ${missing.join(", ")}.`,
    );
  const { files, bytes } = backupSources(copy);
  if (files.size !== manifest.files || bytes !== manifest.bytes)
    return refuse(
      "BACKUP_INCOMPLETE",
      `The backup holds ${files.size} files of ${bytes} bytes, and backup.json records ${String(manifest.files)} files of ${String(manifest.bytes)} bytes.`,
    );
  if (manifest.sha256 !== undefined) {
    try {
      if (!matchesDigests(copy, files, manifest.sha256))
        return refuse(
          "BACKUP_INCOMPLETE",
          "The backup file checksums do not match.",
        );
    } catch {
      return refuse(
        "BACKUP_INCOMPLETE",
        "A backup file could not be verified.",
      );
    }
  }
  const made = manifest.storesVersion ?? manifest.version;
  if (running && typeof made === "string" && isLowerVersion(running, made))
    return refuse(
      "BACKUP_TOO_NEW",
      `Issueyard ${made} made the backup's stores, and this is ${running}. Restore it with ${made} or newer.`,
    );
  const address = readJson(
    path.join(copy, "issueyard", "install.json"),
  )?.address;
  if (typeof address !== "string" || address.toLowerCase() !== owner)
    return refuse(
      "BACKUP_OTHER_OWNER",
      "The backup is of another account's desktop. Only that account can restore it.",
    );
  const { bavail, bsize } = statfsSync(path.dirname(phDir));
  if (bavail * bsize < bytes * SPACE_MARGIN)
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
      bytes,
      files: files.size,
      sameKey:
        key !== null && key === publicKeyOf(path.join(phDir, ".keypair.json")),
    },
  };
}

/** A folder name in `dataDir` that doesn't exist yet. */
function freeName(/** @type {string} */ dataDir, /** @type {string} */ base) {
  let name = base;
  for (let n = 2; existsSync(path.join(dataDir, name)); n++)
    name = `${base}-${n}`;
  return name;
}

/** @param {string} target */
function isEmptyDirectory(target) {
  return isDirectory(target) && readdirSync(target).length === 0;
}

/**
 * The restore, from a request to a journal, then the journal to its end.
 * Every move is a `rename` on the data folder's disk, and the journal's
 * phase is written after each phase, so a start that dies anywhere converges
 * at the next start: forward once the items start moving, backward once a
 * step has failed. Never throws, except when the undo itself fails: the
 * stores must not open on a mix of the two.
 * @param {{ dir: string, now: Date, version: string | null, logger: RestoreLogger, rename?: (from: string, to: string) => void }} input
 *   `dir` is `${userData}/.ph/issueyard`. `rename` is `renameSync`; a test
 *   passes its own to stop the restore after any rename.
 * @returns {RestoreOutcome | null}
 */
export function runRequestedRestore({
  dir,
  now,
  version,
  logger,
  rename = renameSync,
}) {
  const phDir = path.dirname(dir);
  const dataDir = path.dirname(phDir);
  const journalFile = path.join(dir, JOURNAL_FILE);
  const requestFile = path.join(dir, REQUEST_FILE);

  /** @param {RestoreJournal} value */
  const writeJournal = (value) => {
    const temporary = `${journalFile}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      mode: 0o600,
    });
    rename(temporary, journalFile);
  };
  /** @param {RestoreOutcome} outcome */
  const finish = (outcome) => {
    const temporary = path.join(dir, `${OUTCOME_FILE}.tmp`);
    writeFileSync(temporary, `${JSON.stringify(outcome, null, 2)}\n`, {
      mode: 0o600,
    });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path.join(dir, OUTCOME_FILE));
    for (const file of [requestFile, journalFile, `${journalFile}.tmp`])
      rmSync(file, { force: true });
    return outcome;
  };
  /** @param {string} source @param {string} code @param {string} reason */
  const failed = (source, code, reason) => {
    log(logger, "warn", "restore_failed", { error: { code, message: reason } });
    return finish({ ok: false, at: now.toISOString(), source, code, reason });
  };

  /** @type {RestoreJournal | null} */
  let journal = readJson(journalFile);
  if (journal) {
    log(logger, "info", "restore_resumed", { phase: journal.phase });
  } else {
    if (!existsSync(requestFile)) return null;
    const source = String(readJson(requestFile)?.source ?? "");
    const owner = readJson(path.join(dir, "install.json"))?.address;
    const checked = checkBackup({
      source,
      phDir,
      running: version,
      owner: typeof owner === "string" ? owner.toLowerCase() : null,
    });
    if (!checked.ok) return failed(source, checked.code, checked.reason);
    for (const name of readdirSync(dataDir)) {
      if (name.startsWith("issueyard-restore-"))
        rmSync(path.join(dataDir, name), { recursive: true, force: true });
    }
    const stamp = timeStamp(now);
    const incoming = freeName(dataDir, `issueyard-restore-${stamp}`);
    const partial = path.join(dataDir, `${incoming}.partial`);
    try {
      copyBackup(path.join(source, ".ph"), path.join(partial, ".ph"));
      rename(partial, path.join(dataDir, incoming));
      journal = {
        phase: "aside",
        source,
        backup: checked.backup,
        incoming,
        before: freeName(dataDir, `issueyard-before-restore-${stamp}`),
        live: ASIDE_ITEMS.filter((item) => existsSync(path.join(phDir, item))),
      };
      writeJournal(journal);
    } catch (error) {
      for (const folder of [partial, path.join(dataDir, incoming)])
        rmSync(folder, { recursive: true, force: true });
      return failed(source, "RESTORE_FAILED", messageOf(error));
    }
    rmSync(requestFile, { force: true });
  }

  const live = (/** @type {string} */ item) => path.join(phDir, item);
  const aside = (/** @type {string} */ item) =>
    path.join(dataDir, current.before, ".ph", item);
  const copied = (/** @type {string} */ item) =>
    path.join(dataDir, current.incoming, ".ph", item);
  /**
   * Never onto an existing path: a rename replaces a file silently, and the
   * file it replaced may be the only copy. The runner makes an empty store
   * folder before the plugins load, which is no data.
   */
  const move = (/** @type {string} */ from, /** @type {string} */ to) => {
    if (isEmptyDirectory(to)) rmdirSync(to);
    if (existsSync(to)) throw new Error(`${to} is in the way.`);
    mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    rename(from, to);
  };
  /** @type {RestoreJournal} */
  let current = journal;

  if (current.phase === "aside" || current.phase === "in") {
    try {
      if (current.phase === "aside") {
        for (const item of current.live) {
          if (!existsSync(aside(item))) move(live(item), aside(item));
        }
        current = { ...current, phase: "in" };
        writeJournal(current);
      }
      for (const item of BACKUP_ITEMS) {
        if (existsSync(copied(item))) move(copied(item), live(item));
      }
      current = { ...current, phase: "done" };
      writeJournal(current);
    } catch (error) {
      current = { ...current, phase: "undo", reason: messageOf(error) };
      try {
        writeJournal(current);
      } catch {
        // The undo below runs anyway; a start that dies in it redoes the
        // phase it finds.
      }
    }
  }

  if (current.phase === "undo") {
    try {
      undo();
    } catch (error) {
      log(logger, "warn", "restore_undo_failed", {
        error: { code: "RESTORE_INCOMPLETE", message: messageOf(error) },
      });
      throw new Error(
        `RESTORE_INCOMPLETE: the restore couldn't put the data folder back (${messageOf(error)}). The next start tries again.`,
        { cause: error },
      );
    }
    return failed(
      current.source,
      "RESTORE_FAILED",
      current.reason ?? "The restore stopped.",
    );
  }

  const before = path.join(dataDir, current.before);
  try {
    mkdirSync(path.join(before, ".ph"), { recursive: true, mode: 0o700 });
    writeBackupRecords(before, backupSources(path.join(before, ".ph")), {
      now,
      version,
      storesVersion: readStoresVersion(path.join(before, ".ph", "issueyard")),
    });
  } catch (error) {
    log(logger, "warn", "restore_records_unwritten", {
      error: { code: "RESTORE_FAILED", message: messageOf(error) },
    });
  }
  rmSync(path.join(dataDir, current.incoming), {
    recursive: true,
    force: true,
  });
  log(logger, "info", "restore_made", {
    items: current.live.length,
    sameKey: current.backup.sameKey,
  });
  return finish({
    ok: true,
    at: now.toISOString(),
    source: current.source,
    backup: {
      createdAt: current.backup.createdAt,
      version: current.backup.version,
    },
    before,
    sameKey: current.backup.sameKey,
  });

  /**
   * Puts every item back where it was when the restore began. Each step
   * checks the disk first, so it can run again after a start dies in it.
   */
  function undo() {
    for (const item of ASIDE_ITEMS) {
      const restored =
        existsSync(live(item)) &&
        (existsSync(aside(item)) || !current.live.includes(item));
      if (restored) {
        if (isEmptyDirectory(live(item))) rmdirSync(live(item));
        else {
          rmSync(copied(item), { recursive: true, force: true });
          move(live(item), copied(item));
        }
      }
      if (existsSync(aside(item))) move(aside(item), live(item));
    }
    const before = path.join(dataDir, current.before);
    if (filesUnder(before).size === 0)
      rmSync(before, { recursive: true, force: true });
    rmSync(path.join(dataDir, current.incoming), {
      recursive: true,
      force: true,
    });
  }
}

/**
 * Copies the backup's items from `from` into `to`, and checks every file
 * against its source's size.
 * @param {string} from A backup's `.ph`.
 * @param {string} to
 */
function copyBackup(from, to) {
  const sources = backupSources(from);
  mkdirSync(to, { recursive: true, mode: 0o700 });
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
      throw new Error(`The copy of ${file} doesn't match the backup.`);
  }
}

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {RestoreLogger} logger
 * @param {"info" | "warn"} level
 * @param {string} event
 * @param {Record<string, unknown>} fields
 */
function log(logger, level, event, fields) {
  logger[level](
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      component: "restore",
      event,
      ...fields,
    }),
  );
}
