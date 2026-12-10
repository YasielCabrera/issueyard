// 02 "Processor instances" on a real Switchboard with three workspaces, so
// the host runs three instances of every processor (Q31, Q19).
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IssueIndex } from "../../processors/issue-index/index.js";
import type { DB } from "../../processors/issue-index/schema.js";
import { memberFetch, openPairing } from "../harness/agents/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const DELETE = `mutation ($workspaceId: PHID!, $confirmSlug: String!) { deleteWorkspace(workspaceId: $workspaceId, confirmSlug: $confirmSlug) }`;

/** The pending timers of 30 s or more that processor code started, by the file that started them. */
const LONG_MS = 30_000;
const live = new Map<unknown, string>();
const real = {
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
};

function processorSite(): string | undefined {
  const prefix = `${REPO_ROOT}/processors/`;
  for (const line of new Error().stack?.split("\n") ?? []) {
    const at = line.indexOf(prefix);
    if (at < 0) continue;
    const file = line.slice(at + prefix.length).replace(/:\d+:\d+\)?$/, "");
    if (file !== "shared/clock.ts") return file;
  }
  return undefined;
}

function trackTimers() {
  globalThis.setInterval = Object.assign(
    (callback: () => void, ms?: number, ...args: unknown[]) => {
      const handle = real.setInterval(callback, ms, ...args);
      const site = (ms ?? 0) >= LONG_MS ? processorSite() : undefined;
      if (site) live.set(handle, site);
      return handle;
    },
    real.setInterval,
  ) as typeof setInterval;
  globalThis.setTimeout = Object.assign(
    (
      callback: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      const site = (ms ?? 0) >= LONG_MS ? processorSite() : undefined;
      if (!site) return real.setTimeout(callback, ms, ...args);
      const handle: ReturnType<typeof setTimeout> = real.setTimeout(
        (...passed: unknown[]) => {
          live.delete(handle);
          callback(...passed);
        },
        ms,
        ...args,
      );
      live.set(handle, site);
      return handle;
    },
    real.setTimeout,
  ) as typeof setTimeout;
  const clear = (original: (handle?: never) => void) => (handle?: unknown) => {
    live.delete(handle);
    original(handle as never);
  };
  globalThis.clearInterval = clear(real.clearInterval);
  globalThis.clearTimeout = clear(real.clearTimeout);
}

function liveTimers(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const site of live.values()) counts[site] = (counts[site] ?? 0) + 1;
  return counts;
}

let tracker: Tracker;

beforeAll(async () => {
  trackTimers();
  tracker = await startTracker();
}, 60_000);

afterAll(async () => {
  await tracker?.stop();
  Object.assign(globalThis, real);
});

async function indexStore() {
  const { api } = tracker.switchboard.handle as unknown as {
    api: { relationalDb: IRelationalDb };
  };
  return api.relationalDb.createNamespace<DB>(IssueIndex.getNamespace(""));
}

/** Rows of the index tables that hold one row per issue, and the drive the main row names. */
async function indexRows(issueId: string) {
  const db = await indexStore();
  const issues = await db
    .selectFrom("issues")
    .select("drive_id")
    .where("id", "=", issueId)
    .execute();
  const count = async (
    table: "issue_keys" | "issue_search_text" | "status_history",
  ) =>
    (
      await db
        .selectFrom(table)
        .select("issue_id")
        .where("issue_id", "=", issueId)
        .execute()
    ).length;
  return {
    issues: issues.length,
    issue_keys: await count("issue_keys"),
    issue_search_text: await count("issue_search_text"),
    status_history: await count("status_history"),
    driveIds: issues.map((row) => row.drive_id),
  };
}

async function assignNumbers(issueId: string): Promise<number> {
  const operations = await tracker.switchboard.client.read.getOperations(
    issueId,
    { branch: "main", scopes: ["global"] },
  );
  return operations.results.filter(
    (operation) => operation.action.type === "ASSIGN_NUMBER",
  ).length;
}

async function numbered(issueId: string) {
  return until(
    () => indexRows(issueId),
    (rows) => rows.issue_keys > 0,
    15_000,
  );
}

const ALLOCATOR_SWEEP = "allocator/factory.ts";

describe("processor instances on a Switchboard with three drives", () => {
  it(
    "do each issue's work once, keep one route and one timer of each kind, and lose no work when a drive goes",
    { tags: ["slow"], timeout: 120_000 },
    async () => {
      const alice = await tracker.identity("alice");
      const workspaces: TrackerWorkspace[] = [];
      workspaces.push(await tracker.createWorkspace(alice, "drive-one"));
      const timersWithOneDrive = liveTimers();
      expect(timersWithOneDrive[ALLOCATOR_SWEEP]).toBe(1);
      workspaces.push(await tracker.createWorkspace(alice, "drive-two"));
      workspaces.push(await tracker.createWorkspace(alice, "drive-three"));
      expect(liveTimers()).toEqual(timersWithOneDrive);

      const [first, second, third] = workspaces;
      const before = await tracker.createProject(alice, second, "TWO");
      const early = await tracker.createIssue(second, before, "Before");
      const once = {
        issues: 1,
        issue_keys: 1,
        issue_search_text: 1,
        status_history: 1,
      };
      expect(await numbered(early)).toEqual({
        ...once,
        driveIds: [second.driveId],
      });
      expect(await assignNumbers(early)).toBe(1);

      const deleted = await tracker.call(
        DELETE,
        { workspaceId: first.workspaceId, confirmSlug: first.slug },
        alice,
      );
      expect(deleted.errors).toEqual([]);
      const drive = await tracker.switchboard.client.read.get(first.driveId);
      expect(
        (drive.state as unknown as { document: { isDeleted: boolean } })
          .document.isDeleted,
      ).toBe(true);

      const after = await tracker.createProject(alice, third, "THREE");
      const late = await tracker.createIssue(third, after, "After");
      expect(await numbered(late)).toEqual({
        ...once,
        driveIds: [third.driveId],
      });
      expect(await assignNumbers(late)).toBe(1);
      expect(await indexRows(early)).toEqual({
        ...once,
        driveIds: [second.driveId],
      });
      expect(await assignNumbers(early)).toBe(1);

      const { pairingId } = await openPairing(tracker, third, alice);
      const pairing = await memberFetch(
        tracker,
        alice,
        `agents/pairings/${pairingId}`,
      );
      expect(pairing.status).toBe(200);
      expect(liveTimers()).toEqual(timersWithOneDrive);
    },
  );
});
