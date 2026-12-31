// Small stand-ins for a desktop data folder and its backups (15 "Desktop
// backup"): files at the paths a backup copies, without real stores. The
// restore's checks and moves read paths and sizes only.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { BACKUP_ITEMS } from "../../subgraphs/issueyard/desktop-backup.ts";

export const OWNER = "0x00000000000000000000000000000000000000aa";
export const OTHER = "0x00000000000000000000000000000000000000bb";

/** A plugin logger that keeps its lines. */
export function logger() {
  const lines: string[] = [];
  return {
    lines,
    events: () =>
      lines.map((line) => (JSON.parse(line) as { event: string }).event),
    info: (line: string) => lines.push(line),
    warn: (line: string) => lines.push(line),
  };
}

/** The error code a route answered. */
export async function codeOf(response: Response) {
  return ((await response.json()) as { error?: { code: string } }).error?.code;
}

export type FakeData = {
  /** Written into every file, so a test can tell two data folders apart. */
  label: string;
  owner?: string;
  /** The host key's public half. */
  key?: string;
  version?: string;
};

/** A `.ph` with a file at each item a backup copies. */
export function fakePhDir(phDir: string, data: FakeData) {
  const { label, owner = OWNER, key = "live", version = "1.0.0" } = data;
  const files: Record<string, string> = {
    "reactor-storage/PG_VERSION": "17",
    "reactor-storage/base/1/1259": `reactor ${label}`,
    "read-storage/PG_VERSION": "17",
    "read-storage/base/1/1259": `read ${label}`,
    "attachments/v1/ab/abcd": `bytes ${label}`,
    ".keypair.json": JSON.stringify({
      keyPair: { publicKey: { x: `${key}-x`, y: `${key}-y` } },
    }),
    ".renown.json": JSON.stringify({ label }),
    "issueyard/install.json": JSON.stringify({ address: owner }),
    "issueyard/version.json": JSON.stringify({
      version,
      lastGoodVersion: version,
    }),
    "issueyard/kept-credentials.json": JSON.stringify({ label }),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(phDir, file)), { recursive: true });
    writeFileSync(path.join(phDir, file), body);
  }
}

function count(target: string): { files: number; bytes: number } {
  const stat = lstatSync(target);
  if (!stat.isDirectory()) return { files: 1, bytes: stat.size };
  const total = { files: 0, bytes: 0 };
  for (const name of readdirSync(target)) {
    const inner = count(path.join(target, name));
    total.files += inner.files;
    total.bytes += inner.bytes;
  }
  return total;
}

/**
 * A backup folder as `makeBackup` writes it, of a `.ph` made by
 * `fakePhDir`. `manifest` overrides fields of its `backup.json`.
 */
export function fakeBackup(
  folder: string,
  data: FakeData & { manifest?: Record<string, unknown> },
) {
  const phDir = path.join(folder, ".ph");
  fakePhDir(phDir, data);
  const items = BACKUP_ITEMS.filter((item) =>
    existsSync(path.join(phDir, item)),
  );
  const total = { files: 0, bytes: 0 };
  for (const item of items) {
    const inner = count(path.join(phDir, item));
    total.files += inner.files;
    total.bytes += inner.bytes;
  }
  const version = data.version ?? "1.0.0";
  writeFileSync(
    path.join(folder, "backup.json"),
    JSON.stringify({
      format: 1,
      app: "issueyard",
      createdAt: "2026-12-09T10:00:00.000Z",
      version,
      storesVersion: version,
      bytes: total.bytes,
      files: total.files,
      items,
      ...data.manifest,
    }),
  );
  return folder;
}

/**
 * One folder for each refusal of 15 "What a restore checks" but
 * `RESTORE_NO_SPACE`, which needs a full disk, under `root`. The running
 * release is 1.0.0 and the owner is `OWNER`.
 */
export function refusedBackups(root: string) {
  const at = (name: string) => path.join(root, name);
  mkdirSync(at("no-manifest/.ph"), { recursive: true });
  const listedMissing = fakeBackup(at("listed-missing"), { label: "b" });
  rmSync(path.join(listedMissing, ".ph", "attachments"), { recursive: true });
  const required = fakeBackup(at("required-missing"), {
    label: "b",
    manifest: { items: ["reactor-storage"] },
  });
  rmSync(path.join(required, ".ph", "read-storage"), { recursive: true });
  const grown = fakeBackup(at("size-differs"), { label: "b" });
  writeFileSync(path.join(grown, ".ph", "reactor-storage", "extra"), "x");
  return [
    { source: "relative/backup", code: "BACKUP_NOT_FOUND" },
    { source: at("missing"), code: "BACKUP_NOT_FOUND" },
    { source: at("no-manifest"), code: "BACKUP_NOT_FOUND" },
    {
      source: fakeBackup(at("not-issueyard"), {
        label: "b",
        manifest: { app: "something-else" },
      }),
      code: "BACKUP_NOT_FOUND",
    },
    {
      source: fakeBackup(at("format-2"), {
        label: "b",
        manifest: { format: 2 },
      }),
      code: "BACKUP_FORMAT_UNKNOWN",
    },
    { source: listedMissing, code: "BACKUP_INCOMPLETE" },
    { source: required, code: "BACKUP_INCOMPLETE" },
    { source: grown, code: "BACKUP_INCOMPLETE" },
    {
      source: fakeBackup(at("too-new"), { label: "b", version: "1.1.0" }),
      code: "BACKUP_TOO_NEW",
    },
    {
      source: fakeBackup(at("other-owner"), { label: "b", owner: OTHER }),
      code: "BACKUP_OTHER_OWNER",
    },
  ];
}
