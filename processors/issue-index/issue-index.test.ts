import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { issuePolicy } from "../../document-models/issue/policy.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
} from "../../tests/harness/operations/fixtures.js";
import {
  ROSTERS,
  documents,
} from "../../tests/harness/operations/documents.js";
import { applySetAgent } from "../../packages/agent-sessions/src/index.js";
import { IssueIndex, WaitingIndex } from "./processor.js";
import { repairDrives } from "./repair-drives.js";
import type { DB } from "./schema.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function openIndex(
  docs: ReturnType<typeof documents>,
  drives = ["drive-w1"],
) {
  db = createTestRelationalDb();
  const namespace = IssueIndex.getNamespace("any");
  const store = await db.createNamespace<DB>(namespace);
  const instances = drives.map(
    (drive) => new IssueIndex(namespace, {}, store, drive, docs.resolver),
  );
  for (const instance of instances) await instance.initAndUpgrade();
  const deliver = async (...entries: OperationWithContext[]) => {
    for (const instance of instances) await instance.onOperations(entries);
  };
  return { store, deliver };
}

async function counts(store: Awaited<ReturnType<typeof openIndex>>["store"]) {
  const tables = [
    "workspaces",
    "members",
    "projects",
    "statuses",
    "issues",
    "issue_keys",
    "issue_assignees",
    "issue_labels",
    "issue_relations",
    "issue_search_text",
    "status_history",
    "activity",
  ] as const;
  const result: Record<string, number> = {};
  for (const table of tables) {
    const row = await store
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .executeTakeFirstOrThrow();
    result[table] = Number(row.n);
  }
  return result;
}

describe("issue-index", () => {
  it("writes one row per index table for an issue that three drives' instances all receive, twice", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs, ["d1", "d2", "d3"]);
    const operations = [
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1"),
      docs.issueOp(
        "t1",
        "ADD_ASSIGNEE",
        (s) => s.assignees.push({ address: ALICE }),
        {
          input: { address: ALICE },
        },
      ),
      docs.assignNumber("t1", 1),
    ];
    await deliver(...operations);
    await deliver(...operations);
    expect(await counts(store)).toEqual({
      workspaces: 1,
      members: 1,
      projects: 1,
      statuses: 6,
      issues: 1,
      issue_keys: 1,
      issue_assignees: 1,
      issue_labels: 0,
      issue_relations: 0,
      issue_search_text: 1,
      status_history: 1,
      activity: 2,
    });
    const issue = await store
      .selectFrom("issues")
      .select([
        "key",
        "number",
        "drive_id",
        "status_category",
        "created_by",
        "created_by_kind",
      ])
      .executeTakeFirstOrThrow();
    expect(issue).toEqual({
      key: "IY-1",
      number: 1,
      drive_id: "drive-w1",
      status_category: "UNSTARTED",
      created_by: ALICE,
      created_by_kind: "HUMAN",
    });
  });

  it("writes one row per index table when three drives' instances receive the same operations at the same time", async () => {
    const docs = documents();
    const drives = ["d1", "d2", "d3"];
    db = createTestRelationalDb();
    const namespace = IssueIndex.getNamespace("any");
    const store = await db.createNamespace<DB>(namespace);
    const instances = drives.map(
      (drive) => new IssueIndex(namespace, {}, store, drive, docs.resolver),
    );
    for (const instance of instances) await instance.initAndUpgrade();
    const operations = [
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1"),
    ];
    await Promise.all(
      instances.map((instance) => instance.onOperations(operations)),
    );
    const errors = await store
      .selectFrom("index_errors")
      .select("error")
      .execute();
    expect(errors).toEqual([]);
    expect((await counts(store)).statuses).toBe(6);
    expect((await counts(store)).issues).toBe(1);
  });

  it("retains exact deliveries across restart until the primary link arrives", async () => {
    const docs = documents();
    const { store } = await openIndex(docs);
    const resolver = {
      ...docs.resolver,
      driveOf: (id: string) => Promise.resolve(docs.drives.get(id)),
    };
    docs.drives.clear();
    const first = new WaitingIndex(store, resolver);
    await first.start();
    const issue = docs.initIssue("t1", "p1");
    const deliveries = [
      issue,
      docs.assignNumber("t1", 7),
      docs.initIssue("discard", "p1"),
      docs.initProject("p1", "IY"),
      docs.initWorkspace(),
    ];
    try {
      const a = new IssueIndex("IssueIndex", {}, store, "d1", resolver, first);
      const b = new IssueIndex("IssueIndex", {}, store, "d2", resolver, first);
      await Promise.all([
        a.onOperations(deliveries),
        b.onOperations(deliveries),
      ]);
      await a.onOperations([docs.deleteIssue("discard")]);
      expect(
        await store.selectFrom("index_waiting").select("document_id").execute(),
      ).toHaveLength(4);
      expect(
        await store.selectFrom("workspaces").selectAll().execute(),
      ).toEqual([]);
    } finally {
      first.stop();
    }

    const resumed = new WaitingIndex(store, resolver);
    try {
      await resumed.start();
      docs.drives.set(docs.workspaceId, "actual-drive");
      // Reversed parent order may require one pass per dependency.
      for (let i = 0; i < 3; i++) await resumed.retry();
      expect(
        await store.selectFrom("index_waiting").selectAll().execute(),
      ).toEqual([]);
      expect(
        await store.selectFrom("index_errors").selectAll().execute(),
      ).toEqual([]);
      expect(
        await store.selectFrom("workspaces").select("drive_id").execute(),
      ).toEqual([{ drive_id: "actual-drive" }]);
      expect(
        await store
          .selectFrom("issues")
          .select(["id", "key", "drive_id"])
          .execute(),
      ).toEqual([{ id: "t1", key: "IY-7", drive_id: "actual-drive" }]);
      expect(
        await store.selectFrom("status_history").select("issue_id").execute(),
      ).toEqual([{ issue_id: "t1" }]);
    } finally {
      resumed.stop();
    }
  });

  it("suspends pending work on the last disconnect and resumes when a drive returns", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initWorkspace());
    const resolver = {
      ...docs.resolver,
      driveOf: (id: string) => Promise.resolve(docs.drives.get(id)),
    };
    const waiting = new WaitingIndex(store, resolver);
    await waiting.start();
    const open = (id: string) =>
      new IssueIndex("IssueIndex", {}, store, id, resolver, waiting);
    const first = open("d1");
    const second = open("d2");
    try {
      for (const id of ["Alpha", "Beta"]) {
        docs.initProject(id, id.toUpperCase());
        const project = docs.projectOp(id, "INIT_PROJECT", (s) => {
          s.restricted = true;
        });
        await first.onOperations([project]);
      }
      await first.onDisconnect();
      await first.onDisconnect();
      docs.drives.set("Alpha", "first-private");
      await waiting.retry();
      expect(waiting.has("Alpha")).toBe(false);
      expect(waiting.has("Beta")).toBe(true);
      await second.onDisconnect();
      docs.drives.set("Beta", "second-private");
      await waiting.retry();
      expect(waiting.has("Beta")).toBe(true);
      const returning = open("d2");
      await waiting.retry();
      expect(waiting.has("Beta")).toBe(false);
      await returning.onDisconnect();
      expect(
        await store
          .selectFrom("projects")
          .select("drive_id")
          .orderBy("drive_id")
          .execute(),
      ).toEqual([
        { drive_id: "first-private" },
        { drive_id: "second-private" },
      ]);
    } finally {
      waiting.stop();
    }
  });

  it("does not place a restricted project on the primary while its drive is missing", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initWorkspace());
    const resolver = {
      ...docs.resolver,
      driveOf: (id: string) => Promise.resolve(docs.drives.get(id)),
    };
    const waiting = new WaitingIndex(store, resolver);
    await waiting.start();
    try {
      const index = new IssueIndex(
        "IssueIndex",
        {},
        store,
        docs.driveId,
        resolver,
        waiting,
      );
      docs.initProject("private", "PR");
      const project = docs.projectOp("private", "INIT_PROJECT", (s) => {
        s.restricted = true;
      });
      await index.onOperations([project, docs.initIssue("i", "private")]);
      await waiting.retry();
      expect(await store.selectFrom("projects").selectAll().execute()).toEqual(
        [],
      );
      expect(await store.selectFrom("issues").selectAll().execute()).toEqual(
        [],
      );
      docs.drives.set("private", "restricted");
      await waiting.retry();
      expect(
        await store.selectFrom("projects").select("drive_id").execute(),
      ).toEqual([{ drive_id: "restricted" }]);
      expect(
        await store.selectFrom("issues").select("drive_id").execute(),
      ).toEqual([{ drive_id: "restricted" }]);
    } finally {
      waiting.stop();
    }
  });

  it("gives a workspace that 1.0.17 indexed under its own ID its real drive", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1"),
    );
    const tables = ["workspaces", "projects", "members", "issues"] as const;
    const drives = async () => {
      const found = new Set<string>();
      for (const table of tables)
        for (const row of await store
          .selectFrom(table)
          .select("drive_id")
          .execute())
          found.add(row.drive_id);
      return [...found];
    };
    const real = await drives();
    expect(real).toHaveLength(1);
    for (const table of tables)
      await store
        .updateTable(table)
        .set({ drive_id: docs.workspaceId })
        .execute();
    // A restricted project keeps its own drive, so nothing may be guessed.
    await repairDrives(store, async (id) =>
      id === "p1" ? "restricted" : real[0],
    );
    expect(await drives()).toEqual([docs.workspaceId]);
    await repairDrives(store, async () => real[0]);
    expect(await drives()).toEqual(real);
  });

  it("keeps a newer workspace head and roster when two projects resolve a stale snapshot", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const old = { ...docs.workspace, name: "Old", members: [] };
    const workspace = docs.initWorkspace();
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let reads = 0;
    type Snapshot = Awaited<ReturnType<typeof docs.resolver.read>>;
    docs.resolver.read = async (id) => {
      if (id !== docs.workspaceId || ++reads > 2) return undefined;
      if (reads === 2) started.resolve();
      await release.promise;
      return { state: { global: old } } as unknown as Snapshot;
    };
    const projects = [
      deliver(docs.initProject("p1", "IY")),
      deliver(docs.initProject("p2", "TS")),
    ];
    await started.promise;
    await deliver(workspace);
    release.resolve();
    await Promise.all(projects);
    expect(
      await store.selectFrom("index_errors").selectAll().execute(),
    ).toEqual([]);
    expect(
      await store
        .selectFrom("workspaces")
        .select(["name", "head_operation_index"])
        .execute(),
    ).toEqual([
      { name: "Acme", head_operation_index: workspace.operation.index },
    ]);
    expect(
      await store.selectFrom("members").select("handle").execute(),
    ).toEqual([{ handle: "alice" }]);
    expect(
      await store.selectFrom("projects").select("id").execute(),
    ).toHaveLength(2);
  });

  it("indexes concurrent first issues without replacing the project head with an older lookup", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initWorkspace());
    const project = docs.initProject("p1", "IY");
    const state = { ...docs.projects.get("p1")!, key: "OLD" };
    type Snapshot = Awaited<ReturnType<typeof docs.resolver.read>>;
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let reads = 0;
    docs.resolver.read = async (id) => {
      if (id !== "p1") return undefined;
      if (++reads === 2) started.resolve();
      await release.promise;
      return { state: { global: state } } as unknown as Snapshot;
    };
    const first = deliver(docs.initIssue("t1", "p1"));
    const second = deliver(docs.initIssue("t2", "p1"));
    await started.promise;
    await deliver(project);
    release.resolve();
    await Promise.all([first, second]);
    expect(
      await store.selectFrom("index_errors").select("error").execute(),
    ).toEqual([]);
    expect(
      await store
        .selectFrom("projects")
        .select(["key", "head_operation_index"])
        .execute(),
    ).toEqual([{ key: "IY", head_operation_index: project.operation.index }]);
    expect(await counts(store)).toMatchObject({ statuses: 6, issues: 2 });
  });

  it("shows the signer and the operation time for a member's INIT_ISSUE with creator overrides", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1", {
        at: "2026-03-03T10:00:00.000Z",
        createdBy: {
          address: "0x00000000000000000000000000000000000000ff",
          appKey: "did:key:x",
        },
        createdAt: "2020-01-01T00:00:00.000Z",
      }),
    );
    const issue = await store
      .selectFrom("issues")
      .select(["created_by", "created_by_kind", "created_at"])
      .executeTakeFirstOrThrow();
    expect(issue.created_by).toBe(ALICE);
    expect(issue.created_by_kind).toBe("HUMAN");
    expect(new Date(issue.created_at).toISOString()).toBe(
      "2026-03-03T10:00:00.000Z",
    );
    const activity = await store
      .selectFrom("activity")
      .select(["type", "actor_address", "actor_kind", "at"])
      .executeTakeFirstOrThrow();
    expect(activity).toMatchObject({
      type: "issue_created",
      actor_address: ALICE,
      actor_kind: "HUMAN",
    });
    expect(new Date(activity.at).toISOString()).toBe(
      "2026-03-03T10:00:00.000Z",
    );
  });

  it("keeps an ACTIVE key, the MOVED_OUT key of a move, and a DELETED key after deletion", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("pa", "IY"),
      docs.initProject("pb", "OPS"),
      docs.initIssue("t1", "pa"),
      docs.assignNumber("t1", 42),
      docs.issueOp(
        "t1",
        "MOVE_TO_PROJECT",
        (s) => {
          s.formerNumbers.push({
            projectId: "pa",
            number: 42,
            reason: "MOVED",
          });
          s.projectId = "pb";
          s.number = null;
        },
        { input: { projectId: "pb" } },
      ),
      docs.assignNumber("t1", 7),
    );
    const keys = () =>
      store
        .selectFrom("issue_keys")
        .select(["project_id", "number", "state"])
        .orderBy("project_id")
        .execute();
    expect(await keys()).toEqual([
      { project_id: "pa", number: 42, state: "MOVED_OUT" },
      { project_id: "pb", number: 7, state: "ACTIVE" },
    ]);
    const activity = await store
      .selectFrom("activity")
      .select(["type", "summary"])
      .where("type", "=", "move_to_project")
      .executeTakeFirstOrThrow();
    expect(activity.summary).toEqual({
      fromProjectId: "pa",
      fromNumber: 42,
      toProjectId: "pb",
    });

    await deliver(docs.deleteIssue("t1"));
    expect(await keys()).toEqual([
      { project_id: "pa", number: 42, state: "DELETED" },
      { project_id: "pb", number: 7, state: "DELETED" },
    ]);
    expect((await counts(store)).issues).toBe(0);
    expect((await counts(store)).activity).toBe(0);
  });

  it("records status stretches, previous values in activity, and skips operations stored with an error", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1", { title: "Old" }),
      docs.issueOp("t1", "SET_TITLE", (s) => (s.title = "New"), {
        input: { title: "New" },
      }),
      docs.issueOp("t1", "SET_STATUS", (s) => (s.statusId = "done"), {
        input: { statusId: "done" },
      }),
      docs.issueOp("t1", "SET_PRIORITY", () => undefined, {
        input: { priority: "HIGH" },
        error: "StaleRevision",
      }),
      docs.issueOp("t1", "SET_SORT_KEY", (s) => (s.sortKey = "b0"), {
        input: { sortKey: "b0" },
      }),
    );
    const history = await store
      .selectFrom("status_history")
      .select(["status_id", "category", "left_at"])
      .orderBy("entered_at")
      .execute();
    expect(
      history.map((h) => [h.status_id, h.category, h.left_at === null]),
    ).toEqual([
      ["todo", "UNSTARTED", false],
      ["done", "COMPLETED", true],
    ]);
    const activity = await store
      .selectFrom("activity")
      .select(["type", "summary"])
      .orderBy("at")
      .execute();
    expect(activity).toEqual([
      { type: "issue_created", summary: { projectId: "p1" } },
      {
        type: "set_title",
        summary: { changes: [{ field: "title", from: "Old", to: "New" }] },
      },
      { type: "set_status", summary: { from: "todo", to: "done" } },
    ]);
  });

  it("keeps the live session updated last on the row, not the first one working", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const minutes = (n: number) =>
      new Date(
        Date.parse("2026-01-02T10:00:00.000Z") + n * 60_000,
      ).toISOString();
    const report = (at: string, agentId: string) => {
      const input = { id: `r-${agentId}`, agentId, sessionId: "s1", at };
      return docs.issueOp(
        "t1",
        "SET_AGENT",
        (state) => void applySetAgent(state.agents as never, input),
        { input, at },
      );
    };
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1", { at: minutes(-1) }),
      // agent-a's computer crashes after this report; agent-b keeps reporting.
      report(minutes(0), "agent-a"),
      report(minutes(20), "agent-b"),
    );
    const row = await store
      .selectFrom("issues")
      .select(["agent_id", "agent_updated_at"])
      .executeTakeFirstOrThrow();
    expect(row.agent_id).toBe("agent-b");
    expect(new Date(row.agent_updated_at!).toISOString()).toBe(minutes(20));
  });

  // AC 10-76
  it("keeps the agent's last report on the row, and a report that changes nothing adds no activity and no update", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const minutes = (n: number) =>
      new Date(
        Date.parse("2026-01-02T10:00:00.000Z") + n * 60_000,
      ).toISOString();
    const report = (at: string, note: string) => {
      const input = {
        id: `r-${at}`,
        agentId: "agent-1",
        sessionId: "s1",
        note,
        at,
      };
      return docs.issueOp(
        "t1",
        "SET_AGENT",
        (state) => void applySetAgent(state.agents as never, input),
        { input, at },
      );
    };
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1", { at: minutes(-1) }),
      report(minutes(0), "on it"),
    );
    const row = () =>
      store
        .selectFrom("issues")
        .select(["agent_id", "agent_updated_at", "updated_at"])
        .executeTakeFirstOrThrow();
    const started = await row();
    // The bridge's keepalive: the same session, note, tool and folder.
    await deliver(report(minutes(10), "on it"));
    const kept = await row();
    expect(kept.agent_id).toBe("agent-1");
    expect(new Date(kept.agent_updated_at!).toISOString()).toBe(minutes(10));
    expect(kept.updated_at).toEqual(started.updated_at);
    await deliver(report(minutes(15), "writing tests"));
    const activity = await store
      .selectFrom("activity")
      .select("type")
      .orderBy("at")
      .execute();
    expect(activity.map((entry) => entry.type)).toEqual([
      "issue_created",
      "set_agent",
      "agent_working",
    ]);
    expect(new Date((await row()).updated_at).toISOString()).toBe(minutes(15));
  });

  // AC 04-18
  it("quarantines an issue created with another policy or with a creator, and lists the template one", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const template = issuePolicy(ROSTERS, BOT_ADDRESS);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("other", "p1", {
        policy: { grants: template.grants.slice(1) },
      }),
      docs.initIssue("creator", "p1", {
        policy: { grants: template.grants, creator: { address: ALICE } },
      }),
      docs.initIssue("listed", "p1"),
    );
    const listed = await store.selectFrom("issues").select("id").execute();
    expect(listed).toEqual([{ id: "listed" }]);
    const flags = await store
      .selectFrom("document_flags")
      .select(["document_id", "reason", "signer_address", "signer_app_key"])
      .orderBy("document_id")
      .execute();
    expect(flags).toEqual([
      {
        document_id: "creator",
        reason: "OFF_TEMPLATE",
        signer_address: ALICE,
        signer_app_key: ALICE_KEY,
      },
      {
        document_id: "other",
        reason: "OFF_TEMPLATE",
        signer_address: ALICE,
        signer_app_key: ALICE_KEY,
      },
    ]);
    const searchable = await store
      .selectFrom("issue_search_text")
      .select("issue_id")
      .execute();
    expect(searchable).toEqual([{ issue_id: "listed" }]);
  });

  it("marks a document that holds a bot-only operation signed by a member, with either app key", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1"),
      docs.initIssue("t2", "p1"),
      docs.issueOp("t1", "ASSIGN_NUMBER", (s) => (s.number = 5), {
        input: { number: 5, projectId: "p1" },
        signer: { address: ALICE, appKey: ALICE_KEY },
      }),
      docs.issueOp("t2", "ASSIGN_NUMBER", (s) => (s.number = 6), {
        input: { number: 6, projectId: "p1" },
        signer: { address: BOT_ADDRESS, appKey: "did:key:not-the-bot" },
      }),
    );
    const flags = await store
      .selectFrom("document_flags")
      .select(["document_id", "reason"])
      .orderBy("document_id")
      .execute();
    expect(flags).toEqual([
      { document_id: "t1", reason: "FORGED_OPERATION" },
      { document_id: "t2", reason: "FORGED_OPERATION" },
    ]);
  });

  it("records an operation it can't index instead of throwing", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initIssue("t1", "missing-project"));
    const errors = await store
      .selectFrom("index_errors")
      .select(["document_id", "error"])
      .execute();
    expect(errors).toEqual([
      {
        document_id: "t1",
        error: "The project missing-project isn't indexed yet.",
      },
    ]);
  });

  it("updates issue keys and categories when the project's key or a status category changes", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1"),
      docs.assignNumber("t1", 3),
      docs.projectOp("p1", "SET_PROJECT_KEY", (s) => (s.key = "WEB")),
      docs.projectOp("p1", "UPDATE_STATUS", (s) => {
        s.statuses[1].category = "STARTED";
      }),
    );
    const issue = await store
      .selectFrom("issues")
      .select(["key", "status_category"])
      .executeTakeFirstOrThrow();
    expect(issue).toEqual({ key: "WEB-3", status_category: "STARTED" });
  });
});

describe("planner statistics", () => {
  it("analyzes its tables after 500 operations, as autovacuum would on Postgres", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    // The test database holds this namespace only.
    const analyzed = async () =>
      (
        await sql<{
          n: number;
        }>`select count(*)::int as n from pg_stats where tablename = 'issues'`.execute(
          store,
        )
      ).rows[0].n;
    await deliver(docs.initWorkspace(), docs.initProject("p1", "IY"));
    const issues = Array.from({ length: 249 }, (_, n) =>
      docs.initIssue(`t${n}`, "p1", { title: `Issue ${n}` }),
    );
    await deliver(...issues);
    expect(await analyzed()).toBe(0);
    await deliver(
      ...Array.from({ length: 249 }, (_, n) =>
        docs.assignNumber(`t${n}`, n + 1),
      ),
    );
    expect(await analyzed()).toBeGreaterThan(0);
  });
});
