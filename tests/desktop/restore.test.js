// @ts-check
// The desktop restore (15 "Desktop backup"): what the bootstrap plugin does
// at the start after a request. The first test uses real PGlite stores and
// the plugin as the runner loads it; the others use small stand-in files,
// because the swap only moves paths.
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeBackup } from "../../hosts/desktop/plugins/backup.js";
import bootstrapPlugin from "../../hosts/desktop/plugins/bootstrap.js";
import {
  checkBackup,
  REQUIRED_ITEMS,
  runRequestedRestore,
} from "../../hosts/desktop/plugins/restore.js";
import { claimInstall } from "../../subgraphs/issueyard/bootstrap-claim.ts";
import {
  checkBackup as routeCheck,
  REQUIRED_ITEMS as ROUTE_REQUIRED,
  requestRestore,
  restoreState,
} from "../../subgraphs/issueyard/desktop-restore.ts";
import {
  fakeBackup,
  fakePhDir,
  OWNER,
  refusedBackups,
} from "./backup-fixture.ts";

const NOW = new Date("2026-12-09T12:00:00Z");
const BEFORE = "issueyard-before-restore-20261209-120000";

/** @type {string} */ let root;
/** @type {string} */ let dataDir;
/** @type {string} */ let phDir;
/** @type {string} */ let dir;
/** @type {string} */ let source;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "restore-test-"));
  dataDir = path.join(root, "data");
  phDir = path.join(dataDir, ".ph");
  dir = path.join(phDir, "issueyard");
  source = path.join(root, "backups", "issueyard-backup-20261209-100000");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function logger() {
  /** @type {string[]} */
  const lines = [];
  return {
    lines,
    events: () => lines.map((line) => JSON.parse(line).event),
    info: (/** @type {string} */ line) => lines.push(line),
    warn: (/** @type {string} */ line) => lines.push(line),
  };
}

function ask(from = source) {
  requestRestore(dir, {
    source: from,
    requestedAt: "2026-12-09T11:59:00.000Z",
    by: OWNER,
  });
}

/**
 * Every file under `folder`, relative with `/`, and its sha256.
 * @param {string} folder
 */
function fingerprint(folder) {
  /** @type {Record<string, string>} */
  const sums = {};
  const visit = (/** @type {string} */ relative) => {
    const full = path.join(folder, relative);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full)) visit(path.join(relative, name));
    } else {
      sums[relative.split(path.sep).join("/")] = createHash("sha256")
        .update(readFileSync(full))
        .digest("hex");
    }
  };
  if (existsSync(folder)) visit("");
  return sums;
}

/**
 * @param {string} store
 * @param {[number, string][]} rows
 */
async function insert(store, rows) {
  const db = new PGlite(store);
  await db.exec(
    "create table if not exists kept (id int primary key, body text)",
  );
  for (const [id, body] of rows)
    await db.query("insert into kept values ($1, $2)", [id, body]);
  await db.close();
}

/** @param {string} store */
async function rowsOf(store) {
  const db = new PGlite(store);
  const { rows } = await db.query("select id, body from kept order by id");
  await db.close();
  return rows;
}

/** A live data folder of stand-ins, with the records a start leaves. */
function fakeLive() {
  fakePhDir(phDir, { label: "live" });
  mkdirSync(path.join(dir, "previous", "0.9.0"), { recursive: true });
  writeFileSync(path.join(dir, "previous", "0.9.0", "old"), "old stores");
  mkdirSync(path.join(phDir, "run"), { recursive: true });
  writeFileSync(path.join(phDir, "run", "desktop.json"), "{}");
  writeFileSync(path.join(dir, "last-backup.json"), '{"ok":true}');
  fakeBackup(source, { label: "backup" });
}

/** The files `fakePhDir` writes, by whose data they hold. */
function labelled() {
  return {
    reactor: readFileSync(
      path.join(phDir, "reactor-storage", "base", "1", "1259"),
      "utf8",
    ),
    read: readFileSync(
      path.join(phDir, "read-storage", "base", "1", "1259"),
      "utf8",
    ),
    attachment: readFileSync(
      path.join(phDir, "attachments", "v1", "ab", "abcd"),
      "utf8",
    ),
    renown: readFileSync(path.join(phDir, ".renown.json"), "utf8"),
  };
}

/** No journal, request, copy or partial folder is left. */
function expectSettled() {
  expect(existsSync(path.join(dir, "restore-journal.json"))).toBe(false);
  expect(existsSync(path.join(dir, "restore-request.json"))).toBe(false);
  expect(
    readdirSync(dataDir).filter((name) =>
      name.startsWith("issueyard-restore-"),
    ),
  ).toEqual([]);
}

describe("the desktop restore", () => {
  it("lists the same required items for the route's check and the start's", () => {
    expect(ROUTE_REQUIRED).toEqual(REQUIRED_ITEMS);
  });

  // AC 15-24
  it("refuses the same folders with the same codes on the route and at the start", () => {
    fakeLive();
    const input = { phDir, running: "1.0.0", owner: OWNER };
    for (const { source: folder, code } of refusedBackups(
      path.join(root, "refused"),
    )) {
      const atStart = checkBackup({ ...input, source: folder });
      const onRoute = routeCheck({ ...input, source: folder });
      expect(atStart.ok ? "ok" : atStart.code, folder).toBe(code);
      expect(onRoute.ok ? "ok" : onRoute.code, folder).toBe(code);
    }
    expect(checkBackup({ ...input, source })).toEqual(
      routeCheck({ ...input, source }),
    );
  });

  // AC 15-26
  it("puts the backup's items in place at the next start and moves the replaced ones into the pre-restore folder", async () => {
    mkdirSync(dir, { recursive: true });
    await insert(path.join(phDir, "reactor-storage"), [[1, "in the backup"]]);
    await insert(path.join(phDir, "read-storage"), [[7, "a notification"]]);
    mkdirSync(path.join(phDir, "attachments", "5b"), { recursive: true });
    writeFileSync(path.join(phDir, "attachments", "5b", "5bc0ffee"), "bytes");
    writeFileSync(
      path.join(phDir, ".keypair.json"),
      JSON.stringify({ keyPair: { publicKey: { x: "k", y: "k" } } }),
    );
    writeFileSync(path.join(phDir, ".renown.json"), '{"credential":"c"}');
    claimInstall(dir, OWNER, new Date("2026-12-09T09:00:00Z"));
    writeFileSync(
      path.join(dir, "version.json"),
      JSON.stringify({ version: "1.0.0", lastGoodVersion: "1.0.0" }),
    );
    writeFileSync(path.join(dir, "kept-credentials.json"), "{}");
    mkdirSync(path.join(root, "backups"), { recursive: true });
    const made = makeBackup({
      phDir,
      destination: path.join(root, "backups"),
      now: new Date("2026-12-09T10:00:00Z"),
      version: "1.0.0",
      storesVersion: "1.0.0",
    });

    // Made after the backup.
    await insert(path.join(phDir, "reactor-storage"), [[2, "made after it"]]);
    writeFileSync(path.join(phDir, "attachments", "5b", "5bd00d"), "later");
    mkdirSync(path.join(dir, "previous", "0.9.0"), { recursive: true });
    writeFileSync(path.join(dir, "previous", "0.9.0", "old"), "old stores");
    for (const [file, body] of [
      ["run/desktop.json", "{}"],
      ["logs/issueyard.log", "a log"],
      ["issueyard/last-backup.json", '{"ok":true}'],
      ["issueyard/secrets.json", '{"issueyard/token-key":"s"}'],
    ]) {
      mkdirSync(path.dirname(path.join(phDir, file)), { recursive: true });
      writeFileSync(path.join(phDir, file), body);
    }
    const replaced = fingerprint(phDir);
    ask(made.path);

    // The runner loads the plugin, which restores before it returns.
    vi.stubEnv("PH_USER_DATA_DIR", dataDir);
    const lines = vi.spyOn(console, "log").mockImplementation(() => {});
    /** @type {string[]} */
    let events;
    try {
      expect(bootstrapPlugin({ connectPort: 3000 }).name).toBe(
        "issueyard-bootstrap",
      );
      events = lines.mock.calls.map(([line]) => JSON.parse(line).event);
    } finally {
      vi.unstubAllEnvs();
      lines.mockRestore();
    }
    expect(events).toEqual(["restore_made"]);

    expect(await rowsOf(path.join(phDir, "reactor-storage"))).toEqual([
      { id: 1, body: "in the backup" },
    ]);
    expect(await rowsOf(path.join(phDir, "read-storage"))).toEqual([
      { id: 7, body: "a notification" },
    ]);
    expect(existsSync(path.join(phDir, "attachments", "5b", "5bd00d"))).toBe(
      false,
    );
    expect(existsSync(path.join(dir, "previous"))).toBe(false);
    for (const file of [
      "run/desktop.json",
      "logs/issueyard.log",
      "issueyard/last-backup.json",
      "issueyard/secrets.json",
    ])
      expect(fingerprint(phDir)[file], file).toBe(replaced[file]);

    const befores = readdirSync(dataDir).filter((name) =>
      name.startsWith("issueyard-before-restore-"),
    );
    expect(befores).toHaveLength(1);
    const before = path.join(dataDir, befores[0]);
    const kept = fingerprint(path.join(before, ".ph"));
    for (const [file, sum] of Object.entries(replaced)) {
      const moved = !/^(run|logs)\/|last-backup|secrets/.test(file);
      expect(kept[file], file).toBe(moved ? sum : undefined);
    }
    // Opening a PGlite store writes a checkpoint, even for a read.
    const inspection = path.join(root, "inspection");
    cpSync(path.join(before, ".ph", "reactor-storage"), inspection, {
      recursive: true,
    });
    expect(await rowsOf(inspection)).toEqual([
      { id: 1, body: "in the backup" },
      { id: 2, body: "made after it" },
    ]);
    expect(
      checkBackup({ source: before, phDir, running: "1.0.0", owner: OWNER }),
    ).toMatchObject({ ok: true, backup: { sameKey: true } });
    expect(restoreState(dir).last).toEqual({
      ok: true,
      at: expect.any(String),
      source: made.path,
      backup: { createdAt: "2026-12-09T10:00:00.000Z", version: "1.0.0" },
      before,
      sameKey: true,
    });
    expectSettled();
  }, 30_000);

  it("rejects same-size corruption before touching live data, while reading old format-one backups", () => {
    fakePhDir(phDir, { label: "safe" });
    const made = makeBackup({
      phDir,
      destination: root,
      now: NOW,
      version: "1.0.0",
      storesVersion: "1.0.0",
    });
    const args = { source: made.path, phDir, running: "1.0.0", owner: OWNER };
    const prior = fingerprint(phDir);
    for (const check of [routeCheck, checkBackup])
      expect(check(args).ok).toBe(true);
    const file = path.join(made.path, ".ph", "attachments/v1/ab/abcd");
    writeFileSync(file, "bytes lost");
    for (const check of [routeCheck, checkBackup])
      expect(check(args)).toMatchObject({
        ok: false,
        code: "BACKUP_INCOMPLETE",
      });
    expect(fingerprint(phDir)).toEqual(prior);
    writeFileSync(file, "bytes safe");
    const record = path.join(made.path, "backup.json");
    const manifest = JSON.parse(readFileSync(record, "utf8"));
    delete manifest.sha256;
    writeFileSync(record, JSON.stringify(manifest));
    for (const check of [routeCheck, checkBackup])
      expect(check(args).ok).toBe(true);
  });

  // AC 15-27
  // The two matrices copy the data folder about 50 times. Alone they take
  // under a second; on a loaded runner the disk makes them take up to 20 s.
  const MATRIX_TIMEOUT = 60_000;

  it(
    "finishes the restore at the next start after a start killed after any rename",
    () => {
      fakeLive();
      ask();
      const runner = path.join(phDir, "reactor-storage");
      /** @type {string[]} */
      const snapshots = [];
      const snapshot = () => {
        const copy = path.join(root, "snapshots", String(snapshots.length));
        cpSync(dataDir, copy, { recursive: true });
        snapshots.push(copy);
      };
      snapshot();
      runRequestedRestore({
        dir,
        now: NOW,
        version: "1.0.0",
        logger: logger(),
        rename: (from, to) => {
          renameSync(from, to);
          snapshot();
        },
      });
      // The copy, the journal's three phases, and nine items each way but
      // the pre-update copy, which has no way back in.
      expect(snapshots.length).toBe(1 + 1 + 3 + 9 + 8);

      for (const killedAt of snapshots) {
        rmSync(dataDir, { recursive: true, force: true });
        cpSync(killedAt, dataDir, { recursive: true });
        // The runner makes the store folder before it loads the plugin.
        mkdirSync(runner, { recursive: true });
        const log = logger();
        const outcome = runRequestedRestore({
          dir,
          now: NOW,
          version: "1.0.0",
          logger: log,
        });
        expect(outcome, killedAt).toMatchObject({ ok: true });
        expect(log.events().at(-1)).toBe("restore_made");
        expect(Object.values(labelled()).join()).not.toContain("live");
        const before = path.join(dataDir, BEFORE, ".ph");
        expect(
          readFileSync(path.join(before, ".renown.json"), "utf8"),
          killedAt,
        ).toContain("live");
        expect(
          readFileSync(
            path.join(before, "reactor-storage", "base", "1", "1259"),
            "utf8",
          ),
        ).toBe("reactor live");
        expect(existsSync(path.join(before, "issueyard", "previous"))).toBe(
          true,
        );
        expect(existsSync(path.join(phDir, "run", "desktop.json"))).toBe(true);
        expectSettled();
      }
    },
    MATRIX_TIMEOUT,
  );

  // AC 15-27
  it(
    "puts every item back when a step fails, also after a start killed during that undo",
    () => {
      fakeLive();
      const untouched = fingerprint(phDir);
      ask();
      let renames = 0;
      runRequestedRestore({
        dir,
        now: NOW,
        version: "1.0.0",
        logger: logger(),
        rename: (from, to) => {
          renames += 1;
          renameSync(from, to);
        },
      });

      for (let failAt = 1; failAt <= renames; failAt++) {
        for (const undoKilledAt of [0, 1, 2, 5]) {
          rmSync(dataDir, { recursive: true, force: true });
          fakeLive();
          ask();
          let calls = 0;
          const log = logger();
          const start = () =>
            runRequestedRestore({
              dir,
              now: NOW,
              version: "1.0.0",
              logger: log,
              rename: (from, to) => {
                calls += 1;
                if (calls === failAt)
                  throw new Error("EIO: the disk went away");
                if (undoKilledAt > 0 && calls === failAt + undoKilledAt)
                  throw new Error("killed");
                renameSync(from, to);
              },
            });
          let outcome;
          try {
            outcome = start();
          } catch (error) {
            expect(String(error)).toContain("RESTORE_INCOMPLETE");
            outcome = runRequestedRestore({
              dir,
              now: NOW,
              version: "1.0.0",
              logger: log,
            });
          }
          const where = `failed at rename ${failAt}, undo killed at ${undoKilledAt}`;
          expect(outcome, where).toMatchObject({
            ok: false,
            code: "RESTORE_FAILED",
          });
          expect(log.events().at(-1)).toBe("restore_failed");
          expect(fingerprint(phDir), where).toEqual({
            ...untouched,
            "issueyard/last-restore.json": expect.any(String),
          });
          expect(existsSync(path.join(dataDir, BEFORE)), where).toBe(false);
          expectSettled();
        }
      }
    },
    MATRIX_TIMEOUT,
  );

  // AC 15-27
  it("refuses at the start a backup that changed since the request, and moves nothing", () => {
    fakeLive();
    const untouched = fingerprint(phDir);
    ask();
    rmSync(path.join(source, ".ph", "read-storage"), { recursive: true });
    const log = logger();
    const outcome = runRequestedRestore({
      dir,
      now: NOW,
      version: "1.0.0",
      logger: log,
    });
    expect(outcome).toMatchObject({ ok: false, code: "BACKUP_INCOMPLETE" });
    expect(log.events()).toEqual(["restore_failed"]);
    expect(fingerprint(phDir)).toEqual({
      ...untouched,
      "issueyard/last-restore.json": expect.any(String),
    });
    expectSettled();
  });

  it("does nothing at a start without a request", () => {
    fakeLive();
    const untouched = fingerprint(dataDir);
    expect(
      runRequestedRestore({
        dir,
        now: NOW,
        version: "1.0.0",
        logger: logger(),
      }),
    ).toBeNull();
    expect(fingerprint(dataDir)).toEqual(untouched);
  });
});
