/**
 * 10 "Attachments": the directories the bridge reads an attachment `path`
 * from, and its own files, which it refuses inside any of them.
 */
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  type BigIntStats,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { configDir, type StoreOptions } from "./store.js";

export type ReadDirs = {
  cwd: string;
  temp: string;
  /** `serve --attachment-dir`. */
  attachmentDirs: readonly string[];
  /** The client's `file://` roots, as paths. */
  roots: readonly string[];
  /** The bridge's configuration directories. */
  refused: readonly string[];
};

/** `~/.config/issueyard` and the `--config-dir` in use: the connection, the tool cache and a key outside the keychain. */
export const bridgeFiles = (options: StoreOptions): string[] => [
  ...new Set([
    join(homedir(), ".config", "issueyard"),
    resolve(configDir(options)),
  ]),
];

/**
 * The path with every symlink resolved, through the deepest part of it that
 * exists, in the case the file system stores: on a case-insensitive disk
 * `~/.Config/Issueyard` is `~/.config/issueyard`.
 */
function real(target: string): string {
  try {
    return realpathSync.native(target);
  } catch {
    const parent = dirname(target);
    return parent === target ? target : join(real(parent), basename(target));
  }
}

function within(dir: string, file: string): boolean {
  const rel = relative(dir, file);
  return rel === "" || (rel.split(sep)[0] !== ".." && !isAbsolute(rel));
}

/** The directories by name, as an error and the `path` description show them. */
export function describeDirs(dirs: ReadDirs): string {
  return [
    `the working directory ${resolve(dirs.cwd)}`,
    `the temp directory ${resolve(dirs.temp)}`,
    ...dirs.attachmentDirs.map(
      (dir) => `the attachment directory ${resolve(dirs.cwd, dir)}`,
    ),
    ...dirs.roots.map((dir) => `the client's root ${dir}`),
  ].join(", ");
}

const refusedError = (path: string, dirs: ReadDirs) =>
  `${path} is in the bridge's own configuration (${dirs.refused.map((dir) => resolve(dirs.cwd, dir)).join(", ")}), which it never attaches.`;

/** The real file to read for `path`, or why the bridge refuses it. */
export function attachmentFile(
  path: string,
  dirs: ReadDirs,
): { file: string } | { error: string } {
  const file = real(resolve(dirs.cwd, path));
  if (dirs.refused.some((dir) => within(real(resolve(dirs.cwd, dir)), file)))
    return { error: refusedError(path, dirs) };
  const readable = [dirs.cwd, dirs.temp, ...dirs.attachmentDirs, ...dirs.roots];
  if (readable.some((dir) => within(real(resolve(dirs.cwd, dir)), file)))
    return { file };
  return {
    error: `${path} is outside the directories the bridge reads attachments from: ${describeDirs(dirs)}. Copy the file into one of them first.`,
  };
}

const identity = (stats: BigIntStats) => `${stats.dev}:${stats.ino}`;

/** The files in the refused directories and one level below them (`servers/`, `agents/`), by device and inode. */
function refusedFiles(dirs: ReadDirs): Set<string> {
  const found = new Set<string>();
  const visit = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      try {
        const stats = statSync(join(dir, name), { bigint: true });
        if (stats.isFile()) found.add(identity(stats));
        else if (stats.isDirectory() && depth > 0)
          visit(join(dir, name), depth - 1);
      } catch {
        // Gone since the listing.
      }
    }
  };
  for (const dir of dirs.refused) visit(real(resolve(dirs.cwd, dir)), 1);
  return found;
}

// O_NONBLOCK keeps a FIFO from blocking the open. Neither it nor O_NOFOLLOW
// exists on Windows, where `| undefined` adds no bit.
const READ_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** The largest file an issue takes ([05](05-issues.md) "Attachments"). */
const MAX_BYTES = 50n * 1024n * 1024n;

/**
 * The bytes of the file `path` names, read from the one descriptor the
 * checks ran on, or why the bridge refuses it. Besides `attachmentFile`'s
 * rule it refuses anything but a regular file, a file swapped after the
 * check, and a hard link to one of the bridge's own files.
 */
export function readAttachment(
  path: string,
  dirs: ReadDirs,
): { file: string; bytes: Buffer } | { error: string } {
  const found = attachmentFile(path, dirs);
  if ("error" in found) return found;
  let fd: number;
  try {
    fd = openSync(found.file, READ_FLAGS);
  } catch {
    return { error: `${path} can't be read. Check the path and call again.` };
  }
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile())
      return {
        error: `${path} isn't a regular file, so the bridge doesn't attach it.`,
      };
    // `found.file` is a real path. A directory on it swapped for a symlink
    // before the open either is still there, so the real path differs, or
    // was swapped back, so the file at the path differs.
    if (
      real(found.file) !== found.file ||
      identity(opened) !== identity(statSync(found.file, { bigint: true }))
    )
      return {
        error: `${path} changed while the bridge checked it. Call again.`,
      };
    if (refusedFiles(dirs).has(identity(opened)))
      return { error: refusedError(path, dirs) };
    if (opened.size > MAX_BYTES)
      return {
        error: `${path} is over 50 MiB, the largest file an issue takes.`,
      };
    return { file: found.file, bytes: readFileSync(fd) };
  } catch {
    return { error: `${path} can't be read. Check the path and call again.` };
  } finally {
    closeSync(fd);
  }
}
