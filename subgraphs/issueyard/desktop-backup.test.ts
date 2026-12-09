import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimInstall } from "./bootstrap-claim.js";
import { handleBackup, type BackupRouteDeps } from "./desktop-backup.js";

const OWNER = "0x00000000000000000000000000000000000000aa";
const OTHER = "0x00000000000000000000000000000000000000bb";
const CONNECT = "http://127.0.0.1:3000";

let root: string;
let dir: string;
let destination: string;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "backup-route-"));
  dir = path.join(root, "data", ".ph", "issueyard");
  destination = path.join(root, "elsewhere");
  mkdirSync(destination, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function deps(): BackupRouteDeps & { warnings: string[] } {
  const warnings: string[] = [];
  return {
    dir,
    allowedOrigin: CONNECT,
    now: () => new Date("2026-12-09T11:00:00Z"),
    warn: (line) => warnings.push(line),
    warnings,
  };
}

const request = (
  body: unknown,
  caller = OWNER,
  origin: string | null = CONNECT,
) => handleBackup("request", origin, { address: caller }, body, deps());

async function codeOf(response: Response) {
  return ((await response.json()) as { error?: { code: string } }).error?.code;
}

const requestFile = () => path.join(dir, "backup-request.json");

describe("the desktop backup routes", () => {
  // AC 15-18
  it("answer only the install's owner, from the Connect origin", async () => {
    const unclaimed = handleBackup(
      "status",
      CONNECT,
      { address: OWNER },
      undefined,
      deps(),
    );
    expect(unclaimed.status).toBe(409);
    claimInstall(dir, OWNER, new Date());

    const anonymous = handleBackup(
      "status",
      CONNECT,
      undefined,
      undefined,
      deps(),
    );
    expect(anonymous.status).toBe(401);
    expect(await codeOf(anonymous)).toBe("UNAUTHENTICATED");

    const other = request({ destination }, OTHER);
    expect(other.status).toBe(403);
    expect(await codeOf(other)).toBe("NOT_OWNER");

    const elsewhere = request({ destination }, OWNER, "https://evil.test");
    expect(elsewhere.status).toBe(403);
    expect(await codeOf(elsewhere)).toBe("ORIGIN_NOT_ALLOWED");
    expect(existsSync(requestFile())).toBe(false);

    const status = handleBackup(
      "status",
      CONNECT,
      { address: OWNER.toUpperCase().replace("0X", "0x") },
      undefined,
      deps(),
    );
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({
      dataDir: path.join(root, "data"),
      last: null,
      pending: null,
    });
  });

  // AC 15-18
  it("refuse a destination that is relative, missing or inside the data folder, and write no request", async () => {
    claimInstall(dir, OWNER, new Date());
    for (const where of [
      "relative/folder",
      path.join(root, "missing"),
      dir,
      path.join(root, "data", ".ph"),
      undefined,
    ]) {
      const refused = request({ destination: where });
      expect(refused.status, String(where)).toBe(400);
      expect(await codeOf(refused)).toBe("BACKUP_DESTINATION_INVALID");
    }
    expect(existsSync(requestFile())).toBe(false);
  });

  // AC 15-18
  it("write the request the next start acts on", async () => {
    claimInstall(dir, OWNER, new Date());
    const accepted = request({ destination });
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toMatchObject({
      pending: { destination, requestedAt: "2026-12-09T11:00:00.000Z" },
    });
    expect(JSON.parse(readFileSync(requestFile(), "utf8"))).toEqual({
      destination,
      requestedAt: "2026-12-09T11:00:00.000Z",
      by: OWNER,
    });
  });
});
