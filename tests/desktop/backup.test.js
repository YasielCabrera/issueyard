// @ts-check
// The desktop backup's copy (15 "Desktop backup"): what the bootstrap plugin
// does at the start after a request. Real PGlite stores, closed as the
// shell's restart leaves them.
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_ITEMS,
  backupName,
  backupSources,
  destinationProblem,
  fileDigest,
  runRequestedBackup,
} from "../../hosts/desktop/plugins/backup.js";
import { bootstrap } from "../../hosts/desktop/plugins/bootstrap.js";
import { claimInstall } from "../../subgraphs/issueyard/bootstrap-claim.ts";
import {
  BACKUP_ITEMS as ROUTE_ITEMS,
  backupState,
  requestBackup,
} from "../../subgraphs/issueyard/desktop-backup.ts";

const OWNER = "0x00000000000000000000000000000000000000aa";
const posix = process.platform !== "win32";

/** @type {string} */ let root;
/** @type {string} */ let phDir;
/** @type {string} */ let dir;
/** @type {string} */ let destination;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "backup-test-"));
  phDir = path.join(root, "data", ".ph");
  mkdirSync(phDir, { recursive: true });
  dir = path.join(phDir, "issueyard");
  destination = path.join(root, "elsewhere");
  mkdirSync(destination, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/**
 * A store with one table and `rows`, closed.
 * @param {string} name
 * @param {[number, string][]} rows
 */
async function store(name, rows) {
  const db = new PGlite(path.join(phDir, name));
  await db.exec("create table kept (id int primary key, body text)");
  for (const [id, body] of rows)
    await db.query("insert into kept values ($1, $2)", [id, body]);
  await db.close();
}

/** @param {string} dataDir */
async function rowsOf(dataDir) {
  const db = new PGlite(dataDir);
  const { rows } = await db.query("select id, body from kept order by id");
  await db.close();
  return rows;
}

/** The sha256 of every file the backup reads. */
function fingerprint() {
  const sums = new Map();
  for (const file of backupSources(phDir).files.keys())
    sums.set(
      file,
      createHash("sha256")
        .update(readFileSync(path.join(phDir, file)))
        .digest("hex"),
    );
  return sums;
}

/** A data folder as a desktop leaves it: stores, identity, records, copies. */
async function desktopData() {
  await store("reactor-storage", [[1, "the workspace"]]);
  await store("read-storage", [[7, "a notification"]]);
  mkdirSync(path.join(phDir, "attachments", "5b"), { recursive: true });
  writeFileSync(path.join(phDir, "attachments", "5b", "5bc0ffee"), "bytes");
  writeFileSync(path.join(phDir, ".keypair.json"), '{"key":"k"}');
  writeFileSync(path.join(phDir, ".renown.json"), '{"credential":"c"}');
  claimInstall(dir, OWNER, new Date("2026-12-09T10:00:00Z"));
  writeFileSync(
    path.join(dir, "version.json"),
    JSON.stringify({ version: "1.0.0", lastGoodVersion: "1.0.0" }),
  );
  writeFileSync(path.join(dir, "kept-credentials.json"), "{}");
  writeFileSync(path.join(dir, "secrets.json"), '{"issueyard/token-key":"s"}');
  mkdirSync(path.join(dir, "previous", "0.9.0"), { recursive: true });
  writeFileSync(path.join(dir, "previous", "0.9.0", "old"), "old stores");
  mkdirSync(path.join(phDir, "run"), { recursive: true });
  writeFileSync(path.join(phDir, "run", "desktop.json"), "{}");
  writeFileSync(path.join(phDir, "reactor-storage.lock"), '{"pid":1}');
}

function logger() {
  /** @type {string[]} */
  const lines = [];
  return {
    lines,
    info: (/** @type {string} */ line) => lines.push(line),
    warn: (/** @type {string} */ line) => lines.push(line),
  };
}

function ask(where = destination) {
  requestBackup(dir, {
    destination: where,
    requestedAt: "2026-12-09T11:00:00.000Z",
    by: OWNER,
  });
}

/**
 * Every path under `folder`, relative, with `/` separators.
 * @param {string} folder
 */
function listing(folder) {
  /** @type {string[]} */
  const found = [];
  const visit = (/** @type {string} */ relative) => {
    const full = path.join(folder, relative);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full)) visit(path.join(relative, name));
    } else found.push(relative.split(path.sep).join("/"));
  };
  visit("");
  return found;
}

describe("the desktop backup", () => {
  it("hashes empty files and every byte across segment boundaries", () => {
    for (const size of [0, 1024 * 1024, 2 * 1024 * 1024 + 37]) {
      const bytes = Buffer.alloc(size, 18);
      if (size) bytes[size - 1] = 42;
      writeFileSync(path.join(root, "segment"), bytes);
      expect(fileDigest(root, "segment")).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
    }
  });

  it("lists the same items for the route's size and the copy", () => {
    expect(ROUTE_ITEMS).toEqual(BACKUP_ITEMS);
  });

  it("names a backup by the UTC time", () => {
    expect(backupName(new Date("2026-12-09T14:03:07.123Z"))).toBe(
      "issueyard-backup-20261209-140307",
    );
  });

  // AC 15-20
  it("copies the stores, attachments, identity and install record at the next start, and leaves out the secrets and copies", async () => {
    await desktopData();
    ask();
    const before = fingerprint();
    const log = logger();
    const now = new Date("2026-12-09T11:00:05Z");

    const outcome = runRequestedBackup({
      dir,
      now,
      version: "1.0.0",
      logger: log,
    });

    expect(outcome).toMatchObject({ ok: true, version: "1.0.0" });
    expect(log.lines.join("\n")).toContain('"event":"backup_made"');
    expect(fingerprint()).toEqual(before);
    expect(existsSync(path.join(dir, "backup-request.json"))).toBe(false);

    const made = path.join(destination, "issueyard-backup-20261209-110005");
    expect(readdirSync(destination)).toEqual([path.basename(made)]);
    const files = listing(path.join(made, ".ph"));
    for (const item of BACKUP_ITEMS)
      expect(
        files.some((file) => file === item || file.startsWith(`${item}/`)),
        item,
      ).toBe(true);
    expect(
      files.filter(
        (file) =>
          file.includes("secrets") ||
          file.includes("previous") ||
          file.startsWith("run/") ||
          file.endsWith(".lock"),
      ),
    ).toEqual([]);
    expect(await rowsOf(path.join(made, ".ph", "reactor-storage"))).toEqual([
      { id: 1, body: "the workspace" },
    ]);
    expect(await rowsOf(path.join(made, ".ph", "read-storage"))).toEqual([
      { id: 7, body: "a notification" },
    ]);
    expect(
      JSON.parse(readFileSync(path.join(made, "backup.json"), "utf8")),
    ).toMatchObject({
      format: 1,
      app: "issueyard",
      version: "1.0.0",
      storesVersion: "1.0.0",
      createdAt: now.toISOString(),
    });
    expect(readFileSync(path.join(made, "RESTORE.txt"), "utf8")).toContain(
      "Restore by hand",
    );
    if (posix) {
      expect(statSync(made).mode & 0o777).toBe(0o700);
      expect(
        statSync(path.join(made, ".ph", ".keypair.json")).mode & 0o777,
      ).toBe(0o600);
    }
    const state = backupState(dir);
    expect(state.last).toMatchObject({ ok: true, path: made });
    expect(state.pending).toBeNull();
    expect(state.dataDir).toBe(path.dirname(phDir));
  }, 30_000);

  // AC 15-20
  it("makes the backup in the bootstrap, before the pre-update copy", async () => {
    await desktopData();
    writeFileSync(
      path.join(dir, "version.json"),
      JSON.stringify({ version: "0.9.0", lastGoodVersion: "0.9.0" }),
    );
    rmSync(path.join(dir, "previous"), { recursive: true });
    ask();
    const log = logger();
    bootstrap({
      dir,
      env: {},
      keychain: null,
      config: { auth: { admins: [] }, attachments: {}, server: { port: 7879 } },
      options: {},
      version: "1.0.0",
      now: new Date("2026-12-09T11:00:05Z"),
      logger: log,
    });
    const events = log.lines.map((line) => JSON.parse(line).event);
    expect(events.indexOf("backup_made")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("backup_made")).toBeLessThan(
      events.indexOf("stores_copied"),
    );
    const made = path.join(destination, "issueyard-backup-20261209-110005");
    expect(
      JSON.parse(readFileSync(path.join(made, "backup.json"), "utf8"))
        .storesVersion,
    ).toBe("0.9.0");
  }, 30_000);

  // AC 15-21
  it("records a failed backup, leaves no finished folder, and the start goes on", async () => {
    await desktopData();
    const gone = path.join(root, "unplugged");
    mkdirSync(gone);
    ask(gone);
    rmSync(gone, { recursive: true });
    const log = logger();
    const config = {
      auth: { admins: ["0xfromenv"] },
      attachments: {},
      server: { port: 7879 },
    };
    bootstrap({
      dir,
      env: {},
      keychain: null,
      config,
      options: {},
      version: "1.0.0",
      now: new Date("2026-12-09T11:00:05Z"),
      logger: log,
    });
    expect(log.lines.join("\n")).toContain('"event":"backup_failed"');
    expect(config.auth.admins).toEqual([OWNER]);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(path.join(dir, "backup-request.json"))).toBe(false);
    expect(backupState(dir).last).toEqual({
      ok: false,
      at: "2026-12-09T11:00:05.000Z",
      destination: gone,
      reason: "The folder doesn't exist.",
    });
  }, 30_000);

  // AC 15-21
  it("refuses a disk without room and a folder inside the data folder", async () => {
    await desktopData();
    expect(
      destinationProblem(destination, phDir, Number.MAX_SAFE_INTEGER),
    ).toBe("The folder's disk doesn't have room for the backup.");
    expect(destinationProblem(path.join(phDir, "issueyard"), phDir, 1)).toMatch(
      /inside the app's data folder/,
    );
    expect(destinationProblem(destination, phDir, 1)).toBeNull();
  }, 30_000);

  it("does nothing at a start without a request", () => {
    const log = logger();
    expect(
      runRequestedBackup({
        dir,
        now: new Date(),
        version: "1.0.0",
        logger: log,
      }),
    ).toBeNull();
    expect(log.lines).toEqual([]);
  });
});
