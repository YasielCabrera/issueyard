import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type * as Fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeBackup,
  fakePhDir,
  OTHER,
  OWNER,
  refusedBackups,
} from "../../tests/desktop/backup-fixture.ts";
import { claimInstall } from "./bootstrap-claim.js";
import { handleBackup } from "./desktop-backup.js";
import {
  handleRestore,
  type RestoreRouteDeps,
  type RestoreStatus,
} from "./desktop-restore.js";

const disk = vi.hoisted(() => ({ full: false }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return {
    ...fs,
    statfsSync: ((target: string) => {
      const stat = fs.statfsSync(target);
      if (disk.full) stat.bavail = 0;
      return stat;
    }) as typeof fs.statfsSync,
  };
});

const CONNECT = "http://127.0.0.1:3000";

let root: string;
let dir: string;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "restore-route-"));
  dir = path.join(root, "data", ".ph", "issueyard");
  disk.full = false;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function deps(): RestoreRouteDeps {
  return {
    dir,
    allowedOrigin: CONNECT,
    version: "1.0.0",
    now: () => new Date("2026-12-09T11:00:00Z"),
    warn: () => {},
  };
}

const post = (body: unknown, caller = OWNER, origin: string | null = CONNECT) =>
  handleRestore("request", origin, { address: caller }, body, deps());

async function codeOf(response: Response) {
  return ((await response.json()) as { error?: { code: string } }).error?.code;
}

const requestFile = () => path.join(dir, "restore-request.json");

/** A claimed live data folder, and a backup of it with another label. */
function claimed() {
  fakePhDir(path.dirname(dir), { label: "live" });
  rmSync(path.join(dir, "install.json"));
  claimInstall(dir, OWNER, new Date());
  return fakeBackup(path.join(root, "backup"), { label: "backup" });
}

describe("the desktop restore routes", () => {
  // AC 15-24
  it("answer only the install's owner, from the Connect origin", async () => {
    const unclaimed = handleRestore(
      "status",
      CONNECT,
      { address: OWNER },
      undefined,
      deps(),
    );
    expect(unclaimed.status).toBe(409);
    const source = claimed();

    const anonymous = handleRestore(
      "status",
      CONNECT,
      undefined,
      undefined,
      deps(),
    );
    expect(anonymous.status).toBe(401);
    expect(await codeOf(anonymous)).toBe("UNAUTHENTICATED");

    const other = post({ source }, OTHER);
    expect(other.status).toBe(403);
    expect(await codeOf(other)).toBe("NOT_OWNER");

    const elsewhere = post({ source }, OWNER, "https://evil.test");
    expect(elsewhere.status).toBe(403);
    expect(await codeOf(elsewhere)).toBe("ORIGIN_NOT_ALLOWED");
    expect(existsSync(requestFile())).toBe(false);

    const status = handleRestore(
      "status",
      CONNECT,
      { address: OWNER },
      undefined,
      deps(),
    );
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({
      last: null,
      pending: null,
      backups: [],
    });
  });

  // AC 15-24
  it("refuse each folder that isn't a backup this desktop can restore, and write no request", async () => {
    claimed();
    const cases = [
      ...refusedBackups(path.join(root, "refused")),
      { source: undefined, code: "BACKUP_NOT_FOUND" },
    ];
    for (const { source, code } of cases) {
      for (const check of [true, false]) {
        const refused = post({ source, check });
        expect(refused.status, String(source)).toBe(400);
        expect(await codeOf(refused), String(source)).toBe(code);
      }
    }
    disk.full = true;
    const full = post({ source: path.join(root, "backup") });
    expect(full.status).toBe(400);
    expect(await codeOf(full)).toBe("RESTORE_NO_SPACE");
    expect(existsSync(requestFile())).toBe(false);
  });

  // AC 15-24
  it("answer what a backup holds on a check, and write the request without one", async () => {
    const source = claimed();
    const checked = post({ source, check: true });
    expect(checked.status).toBe(200);
    const { backup } = (await checked.json()) as {
      backup: { bytes: number };
    };
    expect(backup.bytes).toBeGreaterThan(0);
    expect(backup).toEqual({
      path: source,
      createdAt: "2026-12-09T10:00:00.000Z",
      version: "1.0.0",
      storesVersion: "1.0.0",
      bytes: backup.bytes,
      files: 10,
      sameKey: true,
    });
    expect(existsSync(requestFile())).toBe(false);

    const accepted = post({ source });
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toMatchObject({
      pending: { source, requestedAt: "2026-12-09T11:00:00.000Z" },
    });
    expect(JSON.parse(readFileSync(requestFile(), "utf8"))).toEqual({
      source,
      requestedAt: "2026-12-09T11:00:00.000Z",
      by: OWNER,
    });
  });

  // AC 15-25
  it("say when the backup's signing key isn't this desktop's", async () => {
    claimed();
    const source = fakeBackup(path.join(root, "laptop"), {
      label: "laptop",
      key: "laptop",
    });
    const checked = post({ source, check: true });
    expect(
      ((await checked.json()) as { backup: { sameKey: boolean } }).backup
        .sameKey,
    ).toBe(false);
  });

  // AC 15-30
  it("list the backups in the folders the desktop backed up into, newest first", async () => {
    claimed();
    const dataDir = path.dirname(path.dirname(dir));
    const place = path.join(root, "Backups");
    const gone = path.join(root, "Unplugged");
    mkdirSync(place);
    mkdirSync(gone);
    for (const destination of [place, gone])
      expect(
        handleBackup(
          "request",
          CONNECT,
          { address: OWNER },
          { destination },
          { ...deps(), warn: () => {} },
        ).status,
      ).toBe(202);
    rmSync(gone, { recursive: true });
    const made = (folder: string, createdAt: string, extra = {}) =>
      fakeBackup(folder, { label: "b", ...extra, manifest: { createdAt } });
    const older = made(
      path.join(place, "issueyard-backup-20261201-090000"),
      "2026-12-01T09:00:00.000Z",
    );
    // Renamed by the owner, in the same folder.
    const renamed = made(
      path.join(place, "before the trip"),
      "2026-12-05T09:00:00.000Z",
    );
    const other = made(
      path.join(place, "issueyard-backup-20261206-090000"),
      "2026-12-06T09:00:00.000Z",
      { owner: OTHER },
    );
    made(
      path.join(place, "issueyard-backup-20261207-090000.partial"),
      "2026-12-07T09:00:00.000Z",
    );
    mkdirSync(path.join(place, "holiday photos"));
    // The last backup's folder, made before the places file existed.
    const earlier = path.join(root, "Earlier");
    const last = made(
      path.join(earlier, "issueyard-backup-20261208-090000"),
      "2026-12-08T09:00:00.000Z",
    );
    writeFileSync(
      path.join(dir, "last-backup.json"),
      JSON.stringify({ ok: true, at: "2026-12-08T09:00:00.000Z", path: last }),
    );
    const before = made(
      path.join(dataDir, "issueyard-before-restore-20261209-100000"),
      "2026-12-09T10:00:00.000Z",
    );

    const status = handleRestore(
      "status",
      CONNECT,
      { address: OWNER },
      undefined,
      deps(),
    );
    expect(status.status).toBe(200);
    const { backups } = (await status.json()) as RestoreStatus;
    expect(
      backups.map((backup) => [
        backup.path,
        backup.beforeRestore,
        backup.refusal?.code ?? null,
      ]),
    ).toEqual([
      [before, true, null],
      [last, false, null],
      [other, false, "BACKUP_OTHER_OWNER"],
      [renamed, false, null],
      [older, false, null],
    ]);
    expect(backups[1]).toMatchObject({
      createdAt: "2026-12-08T09:00:00.000Z",
      version: "1.0.0",
    });
    expect(backups[1]?.bytes).toBeGreaterThan(0);
    // A listed backup restores through the same check as a picked folder.
    const checked = post({ source: renamed, check: true });
    expect(checked.status).toBe(200);
    expect(existsSync(requestFile())).toBe(false);
  });
});
