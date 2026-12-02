// 02 "Recovery" on a Switchboard: the read-model store loses the allocator's
// and the index's tables while the reactor store keeps the documents, as a
// restore of one database without the other would. At the next start both
// rebuild from documents, and no number is given again.
import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { freshDataDir } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const LIST = `query ($workspaceId: PHID!, $projectId: PHID) {
  listTickets(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title }
  }
}`;

type Rows = { listTickets: { rows: { id: string; key: string | null }[] } };

const dataDir = freshDataDir("recovery");
let tracker: Tracker | undefined;

afterAll(async () => {
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

/** The PGlite folder of the read-model store under the data dir. */
function readModelDir(): string {
  const ph = join(dataDir, ".ph");
  const candidates = readdirSync(ph).filter((name) => /read/i.test(name));
  const dir = candidates.map((name) => join(ph, name)).find(existsSync);
  if (!dir) throw new Error(`No read-model store under ${ph}`);
  return dir;
}

async function dropTables(): Promise<string[]> {
  const db = new PGlite(readModelDir());
  try {
    // Namespaces are hashed into schema names; find them by their tables.
    const { rows } = await db.query<{ table_schema: string }>(
      `select distinct table_schema from information_schema.tables
       where table_name in ('project_counters', 'ticket_keys')`,
    );
    const lost = rows.map((row) => row.table_schema);
    for (const schema of lost) await db.exec(`drop schema "${schema}" cascade`);
    return lost;
  } finally {
    await db.close();
  }
}

describe("recovery from documents", () => {
  // AC 02-14
  it("rebuilds the allocator and the index after their tables are lost, and numbers the next ticket above the deleted one", async () => {
    tracker = await startTracker({ dataDir, keepData: true });
    const alice = await tracker.identity("alice");
    const workspace: TrackerWorkspace = await tracker.createWorkspace(
      alice,
      "restore",
    );
    const projectId = await tracker.createProject(alice, workspace, "RS");
    const ids: string[] = [];
    for (const title of ["one", "two", "three"])
      ids.push(await tracker.createTicket(workspace, projectId, title));
    const list = () =>
      tracker!.call<Rows>(
        LIST,
        { workspaceId: workspace.workspaceId, projectId },
        alice,
      );
    const numbered = await until(
      list,
      (r) => r.data?.listTickets.rows.filter((row) => row.key).length === 3,
      10_000,
    );
    expect(
      numbered
        .data!.listTickets.rows.map((row) => row.key ?? "")
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["RS-1", "RS-2", "RS-3"]);
    const deleted = await tracker.call(
      `mutation ($w: PHID!, $d: PHID!) { deleteWorkspaceDocument(workspaceId: $w, documentId: $d) }`,
      { w: workspace.workspaceId, d: ids[2] },
      alice,
    );
    expect(deleted.errors).toEqual([]);
    const project = async () =>
      (
        (await tracker!.switchboard.client.read.get(projectId))
          .state as unknown as {
          global: { numberFloor: number };
        }
      ).global.numberFloor;
    expect(await until(project, (floor) => floor >= 3, 10_000)).toBe(3);
    await tracker.stop();
    tracker = undefined;

    expect((await dropTables()).length).toBeGreaterThanOrEqual(2);

    tracker = await startTracker({ dataDir, keepData: true });
    const again = await tracker.identity("alice");
    const rebuilt = await until(
      () =>
        tracker!.call<Rows>(
          LIST,
          { workspaceId: workspace.workspaceId, projectId },
          again,
        ),
      (r) => r.data?.listTickets.rows.length === 2,
      10_000,
    );
    expect(
      rebuilt
        .data!.listTickets.rows.map((row) => row.key ?? "")
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["RS-1", "RS-2"]);

    const next = await tracker.createTicket(workspace, projectId, "four");
    const after = await until(
      () =>
        tracker!.call<Rows>(
          LIST,
          { workspaceId: workspace.workspaceId, projectId },
          again,
        ),
      (r) =>
        r.data?.listTickets.rows.some((row) => row.id === next && row.key) ??
        false,
      10_000,
    );
    expect(
      after.data!.listTickets.rows.find((row) => row.id === next)?.key,
    ).toBe("RS-4");
  }, 180_000);
});
