/** @module-tag slow */
// ISSUEYARD_RELEASE_FIXTURES points to independent, stamped, built checkouts.
// No part of the running desktop profile is used, even for rollback.
import { execFile } from "node:child_process";
import {
  cpSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { generateId } from "document-model";
import { reactorDriveCreateDocument } from "@powerhousedao/reactor-drive";
import {
  IssueV1,
  PlanV1,
  ReactorGroupV1,
} from "../../document-models/index.js";
import type * as ReleasedModels from "../../document-models/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { seedTracker } from "../../scripts/seed/tracker.js";
import { callIndex } from "../api/replica-support.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import { inspectDesktopStores } from "../../scripts/desktop-inventory.ts";
import { hash, seededDesktop, type Seeded } from "./seeded-desktop.js";
import {
  freshDataDir,
  projectRoot,
  startDesktopStack,
  type DesktopStack,
} from "./stack.js";

const root = process.env.ISSUEYARD_RELEASE_FIXTURES;
type Page<T> = { items: T[]; cursor: string | null; hasNextPage: boolean };
type Doc = {
  id: string;
  documentType: string;
  state: { document: { version: number }; global: { title?: string } };
};
type Reactor = ReturnType<typeof seededDesktop>["reactor"];

// Include an unrelated generic drive. Startup cannot adopt it as an
// organization, discard its children or rewrite its selected editor.
async function unrelatedDrive(stack: DesktopStack, reactor: Reactor) {
  const drive = reactorDriveCreateDocument();
  drive.header.name = "Independent files";
  drive.header.slug = "independent-files";
  drive.header.meta = {
    ...drive.header.meta,
    preferredEditor: "external-editor",
  };
  const group = ReactorGroupV1.utils.createDocument();
  group.header.name = "Unrelated group";
  const create =
    "mutation($doc:JSONObject!,$parent:String){createDocument(document:$doc,parentIdOrSlug:$parent){id}}";
  const {
    createDocument: { id },
  } = await reactor<{ createDocument: { id: string } }>(stack, create, {
    doc: drive,
  });
  const file = await reactor<{ createDocument: { id: string } }>(
    stack,
    create,
    { doc: group, parent: id },
  );
  return { drive: id, group: file.createDocument.id };
}

// Register the old client before creating the legacy issue. The normal
// upgrade gate then keeps v1 available through both old and new startups.
async function legacyIssue(
  stack: DesktopStack,
  reactor: Reactor,
  second: Awaited<ReturnType<typeof seedTracker>>,
) {
  const read = async <T>(id: string) => {
    const result = await reactor<{
      document: { document: { state: { global: T } } };
    }>(stack, "query($id:String!){document(identifier:$id){document{state}}}", {
      id,
    });
    return result.document.document.state.global;
  };
  const projectId = second.projectIds[0];
  const project = await read<{ statuses: { id: string; category: string }[] }>(
    projectId,
  );
  const workspace = await read<{
    rosters: RosterIds;
    switchboard: { address: string };
  }>(second.workspaceId);
  const draft = IssueV1.utils.createDocument();
  (draft.state as { auth?: unknown }).auth = issuePolicy(
    workspace.rosters,
    workspace.switchboard.address,
  );
  const {
    createDocument: { id },
  } = await reactor<{ createDocument: { id: string } }>(
    stack,
    "mutation($doc:JSONObject!,$parent:String){createDocument(document:$doc,parentIdOrSlug:$parent){id}}",
    { doc: draft, parent: second.driveId },
  );
  const at = new Date().toISOString();
  const actions = [
    IssueV1.actions.initIssue({
      projectId,
      title: "Kept at v1",
      description: "Legacy issue",
      revisionId: generateId(),
      statusId: project.statuses.find((s) => s.category === "UNSTARTED")!.id,
      sortKey: "a0003",
      priority: "NONE",
      source: "NATIVE",
      at,
    } as never),
    IssueV1.actions.setAgent({
      agentId: "agent-before-upgrade",
      note: "Keep this context",
      at,
    }),
  ].map(({ id, type, input, scope, timestampUtcMs }) => ({
    id,
    type,
    input,
    scope,
    timestampUtcMs,
  }));
  await reactor(
    stack,
    "mutation($id:String!,$actions:[ActionInput!]!){execute(documentIdOrSlug:$id,actions:$actions){id}}",
    { id, actions },
  );
  await expect
    .poll(async () => (await read<{ number: number }>(id)).number, {
      timeout: 60000,
    })
    .toBe(3);

  const plan = PlanV1.utils.createDocument();
  (plan.state as { auth?: unknown }).auth = planPolicy(
    workspace.rosters,
    workspace.switchboard.address,
  );
  const {
    createDocument: { id: planId },
  } = await reactor<{
    createDocument: { id: string };
  }>(
    stack,
    "mutation($doc:JSONObject!,$parent:String){createDocument(document:$doc,parentIdOrSlug:$parent){id}}",
    { doc: plan, parent: second.driveId },
  );
  const init = PlanV1.actions.initPlan({
    issueId: id,
    title: "Plan from the previous desktop",
    body: "Retain this plan and its author",
    actorLabel: "Desktop owner",
    revisionId: generateId(),
    at: new Date().toISOString(),
  });
  await reactor(
    stack,
    "mutation($id:String!,$actions:[ActionInput!]!){execute(documentIdOrSlug:$id,actions:$actions){id}}",
    {
      id: planId,
      actions: [
        {
          id: init.id,
          type: init.type,
          input: init.input,
          scope: init.scope,
          timestampUtcMs: init.timestampUtcMs,
        },
      ],
    },
  );
  await expect
    .poll(() => read(planId), { timeout: 60000 })
    .toMatchObject({
      issueId: id,
      revision: 1,
      number: 1,
    });
}
// The harness has no GitHub account or paired agent. Put pending work into
// the released schemas while this synthetic profile is stopped. Nothing
// becomes due during the rehearsal. A polling peer has no outbound URL.
async function seedPendingWork(profile: string, issue: Seeded) {
  const store = async (name: string) =>
    PGlite.create(path.join(profile, ".ph", name));
  const db = await store("read-storage");
  try {
    const table = async (name: string) => {
      const { rows } = await db.query<{ qualified: string }>(
        `SELECT format('%I.%I', table_schema, table_name) AS qualified
           FROM information_schema.tables WHERE table_name = $1`,
        [name],
      );
      expect(rows).toHaveLength(1);
      return rows[0].qualified;
    };
    // Include private records that an index rebuild or a document export
    // cannot recreate. Keep the repository unbound and the agent unpaired.
    const agentId = generateId();
    await db.query(
      `INSERT INTO ${await table("agent_calls")}
         (id, workspace_id, agent_id, tool, operation_ids, at)
       VALUES ($1, $2, $3, 'iy_issue_get', '[]', NOW())`,
      [generateId(), issue.workspaceId, agentId],
    );
    await db.query(
      `INSERT INTO ${await table("agent_external_refs")}
         (workspace_id, external_ref, project_id, issue_id, agent_id, state, created_at)
       VALUES ($1, 'legacy-import', $2, $3, $4, 'final', NOW())`,
      [issue.workspaceId, issue.projectId, issue.issueId, agentId],
    );
    await db.query(
      `INSERT INTO ${await table("github_issue_links")}
         (workspace_id, github_repo_id, number, issue_id, project_id, tracking, stopped_reason)
       VALUES ($1, 1001, 42, $2, $3, 'STOPPED', 'MISSING')`,
      [issue.workspaceId, issue.issueId, issue.projectId],
    );
    await db.query(
      `INSERT INTO ${await table("attachment_links")}
         (id, workspace_id, document_id, attachment_ref, markdown)
       VALUES ($1, $2, $3, $4, '[evidence](https://example.invalid/file)')`,
      [
        generateId(),
        issue.workspaceId,
        issue.issueId,
        "attachment://v1:" + hash,
      ],
    );
    await db.query(
      `INSERT INTO ${await table("push_queue")}
         (issue_id, comment_id, due_at, queued_at, held_fields, hold_reason, rejected)
       VALUES ($1, '', NOW() + INTERVAL '7 days', NOW(), '["title"]', 'AGENT', '[]')`,
      [issue.issueId],
    );
    await db.query(
      `INSERT INTO ${await table("prepared_writes")}
         (prepare_id, workspace_id, agent_app_key, expires_at, items, heads)
       VALUES ($1, $2, 'offline-agent', NOW() + INTERVAL '7 days', '[]', '{}')`,
      [generateId(), issue.workspaceId],
    );
  } finally {
    await db.close();
  }
  const reactor = await store("reactor-storage");
  try {
    await reactor.query(
      `INSERT INTO reactor.sync_remotes
         (name, collection_id, channel_type, channel_id, channel_parameters, persistence)
       VALUES ('disconnected-fixture', $1, 'polling', $2, '{}', 'durable')`,
      [`drive.main.${issue.driveId}`, generateId()],
    );
    await reactor.query(
      `INSERT INTO reactor.sync_cursors (remote_name, cursor_type, cursor_ordinal)
       VALUES ('disconnected-fixture', 'outbox', 0)`,
    );
    // The dead-letter store persists OperationWithContext. A bare operation
    // index row lacks context.ordinal and cannot be reopened by the release.
    await reactor.query(
      `INSERT INTO reactor.sync_dead_letters
         (id, job_id, job_dependencies, remote_name, document_id, scopes,
          branch, operations, error_source, error_message, error_type)
       SELECT $1, $2, '[]', 'disconnected-fixture', "documentId",
              jsonb_build_array(scope), branch, jsonb_build_array(jsonb_build_object(
                'operation', jsonb_build_object(
                  'id', "opId", 'index', "index", 'skip', skip, 'hash', hash,
                  'timestampUtcMs', "timestampUtcMs", 'action', action),
                'context', jsonb_build_object(
                  'documentId', "documentId", 'documentType', "documentType",
                  'scope', scope, 'branch', branch, 'ordinal', ordinal))),
              'outbox', 'offline at upgrade', 'UNCLASSIFIED'
         FROM reactor.operation_index_operations op
        WHERE "documentId" = $3 AND scope = 'global'
        ORDER BY ordinal DESC LIMIT 1`,
      [generateId(), generateId(), issue.issueId],
    );
  } finally {
    await reactor.close();
  }
}

// Reactor removes a peer when one of its queued operations cannot be read.
// Reproduce this on a stopped fixture, after both restores.
async function missingOperationContext(profile: string) {
  const store = await PGlite.create(
    path.join(profile, ".ph", "reactor-storage"),
  );
  try {
    const changed = await store.query(
      `UPDATE reactor.sync_dead_letters
          SET operations = operations::jsonb #- '{0,context}'
        WHERE remote_name = 'disconnected-fixture'
          AND operations::jsonb #> '{0,context}' IS NOT NULL
        RETURNING id`,
    );
    expect(changed.rows).toHaveLength(1);
  } finally {
    await store.close();
  }
}

// Read the source permissions before stopping the released app. Roster
// sync also runs on a one-minute timer if the first event arrived too early.
async function waitForDeviceAccess(
  url: string,
  owner: TestIdentity,
  device: string,
  drives: string[],
) {
  async function granted(drive: string) {
    const response = await fetch(url + "/graphql/auth", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await owner.bearerToken()}`,
      },
      body: JSON.stringify({
        query: `query($drive:String!){
          documentAccess(documentIdOrSlug:$drive){permissions{userAddress permission}}
        }`,
        variables: { drive },
      }),
    });
    const body = (await response.json()) as {
      data?: {
        documentAccess: {
          permissions: { userAddress: string; permission: string }[];
        };
      };
      errors?: unknown[];
    };
    if (!body.data || body.errors?.length)
      throw new Error(
        "Reading device permissions failed: " + JSON.stringify(body.errors),
      );
    return body.data.documentAccess.permissions.some(
      (row) =>
        row.userAddress === device.toLowerCase() && row.permission === "WRITE",
    );
  }
  await expect
    .poll(() => Promise.all(drives.map(granted)), {
      timeout: 120_000,
      interval: 1000,
    })
    .toEqual(drives.map(() => true));
}

// Validate the operator command independently of the in-process inventory.
// Even a backup that passes every file checksum can be missing a queued row.
async function checkBackupComparison(before: string, upgraded: string) {
  const plugin = path.join(projectRoot, "hosts/desktop/plugins/backup.js");
  const { makeBackup } = (await import(pathToFileURL(plugin).href)) as {
    makeBackup(
      this: void,
      options: {
        phDir: string;
        destination: string;
        now: Date;
        version: string;
        storesVersion: string;
      },
    ): { path: string };
  };
  const scratch = freshDataDir("compare-backups");
  const command = path.join(projectRoot, "scripts/check-desktop-backup.mjs");
  // A synchronous child blocks the other profile's server and test timers.
  // Only the CLI's documented result codes are valid comparison outcomes.
  const compare = (...paths: string[]) =>
    new Promise<{ status: number; stdout: string; stderr: string }>(
      (resolve, reject) => {
        execFile(
          process.execPath,
          [command, ...paths],
          { encoding: "utf8", timeout: 45_000 },
          (error, stdout, stderr) => {
            if (error && error.code !== 1 && error.code !== 2)
              return reject(
                new Error(`Backup comparison failed: ${error.message}`, {
                  cause: error,
                }),
              );
            resolve({ status: Number(error?.code ?? 0), stdout, stderr });
          },
        );
      },
    );
  try {
    const version = (
      JSON.parse(
        readFileSync(path.join(upgraded, ".ph/issueyard/version.json"), "utf8"),
      ) as { version: string }
    ).version;
    const snapshot = (phDir: string) =>
      makeBackup({
        phDir,
        destination: scratch,
        now: new Date(),
        version,
        storesVersion: version,
      }).path;
    const intact = snapshot(path.join(upgraded, ".ph"));
    const same = await compare(before, intact);
    expect(same.status, same.stderr).toBe(0);
    expect(JSON.parse(same.stdout)).toMatchObject({ differences: [] });

    const shadow = path.join(scratch, "shadow");
    cpSync(path.join(intact, ".ph"), shadow, { recursive: true });
    const claim = path.join(shadow, "issueyard/install.json");
    const original = readFileSync(claim);
    const record = JSON.parse(original.toString()) as { claimedAt: string };
    record.claimedAt = "2000-01-01T00:00:00.000Z";
    writeFileSync(claim, JSON.stringify(record));
    const changedClaim = await compare(before, snapshot(shadow));
    expect(changedClaim.status, changedClaim.stderr).toBe(1);
    expect(JSON.parse(changedClaim.stdout)).toMatchObject({
      differences: ["install"],
    });
    writeFileSync(claim, original);
    const store = await PGlite.create(path.join(shadow, "reactor-storage"));
    try {
      const removed = await store.query(
        `DELETE FROM reactor.sync_dead_letters
          WHERE remote_name = 'disconnected-fixture' RETURNING id`,
      );
      expect(removed.rows).toHaveLength(1);
    } finally {
      await store.close();
    }
    const changed = snapshot(shadow);
    const missing = await compare(before, changed);
    expect(missing.status, missing.stderr).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      first: { counts: { sync_dead_letters: 1 } },
      second: { counts: { sync_dead_letters: 0 } },
      differences: ["sync_dead_letters"],
    });

    // Equal file counts and sizes must not hide changed bytes.
    const file = path.join(changed, ".ph/issueyard/version.json");
    const bytes = readFileSync(file);
    bytes[0] ^= 1;
    writeFileSync(file, bytes);
    const damaged = await compare(changed);
    expect(damaged.status).toBe(2);
    expect(damaged.stderr.trim()).toBe("BACKUP_INCOMPLETE");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function storedInventory(profile: string) {
  const { records, report } = await inspectDesktopStores(profile);
  const checker = path.join(projectRoot, "scripts/check-desktop-backup.mjs");
  const { inspectDesktopFiles } = (await import(
    pathToFileURL(checker).href
  )) as {
    inspectDesktopFiles(this: void, root: string): typeof records;
  };
  Object.assign(records, inspectDesktopFiles(path.join(profile, ".ph")));
  expect(report).toMatchObject({
    workspaces: 2,
    inactive: 1,
    conflicts: [],
    disagreements: [],
    wrongIndex: [],
    missingIndex: [],
  });
  return records;
}

async function inventory(
  stack: DesktopStack,
  reactor: ReturnType<typeof seededDesktop>["reactor"],
) {
  async function all<T>(field: string, id?: string) {
    const rows: T[] = [];
    const cursors = new Set<string>();
    let cursor: string | null = null;
    for (;;) {
      const { page }: { page: Page<T> } = await reactor(
        stack,
        `query ($paging: PagingInput${id ? ", $id: String!" : ""}) { page: ${field} hasNextPage cursor } }`,
        { id, paging: { limit: 10, cursor } },
      );
      rows.push(...page.items);
      if (!page.hasNextPage) return rows;
      if (!page.cursor || cursors.has(page.cursor))
        throw new Error("Invalid inventory cursor");
      cursor = page.cursor;
      cursors.add(cursor);
    }
  }
  const types = [
    "powerhouse/reactor-drive",
    "powerhouse/reactor-group",
    "issueyard/account",
    "issueyard/workspace",
    "issueyard/project",
    "issueyard/issue",
    "issueyard/plan",
    "issueyard/dashboard",
    "issueyard/view",
    "issueyard/initiative",
  ];
  const docs = (
    await Promise.all(
      types.map((type) =>
        all<Doc>(
          `findDocuments(search:{type:"${type}"}, paging:$paging) { items { id name slug documentType protocolVersions meta state revisionsList{scope revision} createdAtUtcIso lastModifiedAtUtcIso }`,
        ),
      ),
    )
  ).flat();
  const byId: Record<string, unknown> = {};
  for (const doc of docs) {
    const edges = await all(
      "documentOutgoingRelationshipEdges(sourceIdOrSlug:$id, paging:$paging) { items { sourceId targetId relationshipType metadata }",
      doc.id,
    );
    const history = await all(
      'documentOperations(filter:{documentIdOrSlug:$id, scopes:["document","global","auth","local"]}, paging:$paging) { items { id index timestampUtcMs skip hash error action { id type input timestampUtcMs scope context { signer { user { address } app { key } signatures } } } }',
      doc.id,
    );
    const order = (a: unknown, b: unknown) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b));
    byId[doc.id] = {
      doc,
      edges: edges.sort(order),
      history: history.sort(order),
    };
  }
  expect(
    docs.filter((d) => d.documentType === "issueyard/workspace"),
  ).toHaveLength(2);
  const issues = docs.filter((d) => d.documentType === "issueyard/issue");
  expect(issues).toHaveLength(4);
  expect(
    issues.map((i) => i.state.document.version).sort((a, b) => a - b),
  ).toEqual([1, 2, 2, 2]);
  expect(
    issues.find((i) => i.state.document.version === 1)?.state.global,
  ).toMatchObject({ title: "Kept at v1" });
  const plans = docs.filter((d) => d.documentType === "issueyard/plan");
  expect(plans).toHaveLength(1);
  expect(plans[0].state.global).toMatchObject({
    title: "Plan from the previous desktop",
    body: "Retain this plan and its author",
    revision: 1,
    number: 1,
  });
  expect(
    docs.filter((d) => d.documentType === "issueyard/account"),
  ).toHaveLength(1);
  expect(
    docs.filter((d) => d.documentType === "powerhouse/reactor-drive").length,
  ).toBeGreaterThanOrEqual(4);
  return byId;
}

// Compare what each release actually shipped. The profiles below can only
// exercise a subset of the signed actions an older installation may contain.
async function shippedSchemas(release: string) {
  const file = path.join(root!, release, "dist/node/document-models/index.mjs");
  const models = (await import(
    pathToFileURL(file).href
  )) as typeof ReleasedModels;
  const schemas = new Map<string, unknown>();
  for (const model of Object.values(models)) {
    if (!("documentModel" in model)) continue;
    const { id, specifications } = model.documentModel.global;
    const spec = specifications.find((item) => item.version === model.version);
    const key = id + "@" + model.version;
    if (!spec || schemas.has(key))
      throw new Error("Invalid model export " + key);
    schemas.set(key, {
      states: Object.fromEntries(
        Object.entries(spec.state).map(([scope, state]) => [
          scope,
          state.schema,
        ]),
      ),
      actions: spec.modules
        .flatMap((module) => module.operations)
        .map(({ name, scope, schema }) => ({ name, scope, schema }))
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    });
  }
  return schemas;
}

describe.skipIf(!root)(
  "real releases preserve the complete desktop graph",
  () => {
    it.each(["v1.0.12", "v1.0.17"])(
      "keeps all compiled state and action schemas from %s",
      async (tag) => {
        const before = await shippedSchemas(tag);
        const after = await shippedSchemas("candidate");
        expect([...before.keys()]).toEqual(
          expect.arrayContaining([
            "issueyard/workspace@1",
            "issueyard/issue@1",
            "issueyard/issue@2",
            "issueyard/plan@1",
            "powerhouse/reactor-group@1",
          ]),
        );
        for (const [key, schemas] of before) {
          expect(after.get(key), key).toEqual(schemas);
        }
      },
      60_000,
    );

    // Each release has an independent identity provider, profiles, checkpoints,
    // port pair and report. Keep the restarts within one profile sequential.
    it.concurrent.each([
      ["v1.0.12", 18973],
      ["v1.0.17", 18975],
    ] as const)(
      "%s to candidate, restart twice and roll back in isolation",
      async (tag, port) => {
        const dataDir = freshDataDir("released");
        const snapshot = freshDataDir("checkpoint");
        const rollback = freshDataDir("rollback");
        const renown = await RenownDouble.start();
        const owner = await renown.identity("owner");
        renown.account("owner");
        const { seed, reactor, expectDataIntact } = seededDesktop({
          renown: () => renown,
          owner: () => owner,
        });
        async function run<T>(
          version: string,
          profile: string,
          test: (stack: DesktopStack) => Promise<T>,
        ) {
          const projectDirectory = path.join(root!, version);
          const stack = await startDesktopStack({
            projectDirectory,
            dataDir: profile,
            renownUrl: renown.url,
            switchboardPort: port,
            connectPort: port + 1,
            readyTimeoutMs: 60_000,
          });
          try {
            const record = JSON.parse(
              readFileSync(
                path.join(profile, ".ph/issueyard/version.json"),
                "utf8",
              ),
            ) as { version: string };
            expect(record.version).toBe(
              (
                JSON.parse(
                  readFileSync(
                    path.join(projectDirectory, "package.json"),
                    "utf8",
                  ),
                ) as { version: string }
              ).version,
            );
            return await test(stack);
          } finally {
            await stack.stop();
          }
        }
        try {
          const seeded = await run(tag, dataDir, async (stack) => {
            const first = await seed(stack);
            const url = stack.switchboardUrl;
            // Register before creating more rosters. The released app
            // reconciles device permissions asynchronously on roster changes.
            const oldDevice = await renown.identity("owner", "device");
            const registered = await callIndex(
              { url },
              owner,
              "mutation($input:DeviceInput!){registerDevice(input:$input)}",
              {
                input: {
                  id: generateId(),
                  label: "Old laptop",
                  switchboardKey: oldDevice.appKey,
                  clientVersion: "1.0.11",
                },
              },
            );
            expect(registered.errors).toBeUndefined();
            const second = await seedTracker(
              { url, owner, renown },
              { seed: 1515, issues: 2, projects: 1, members: 0 },
            );
            const invitation = await callIndex(
              { url },
              owner,
              `mutation ($w: PHID!) {
                 createInvite(input: { workspaceId: $w, role: MEMBER, expiresInDays: 7, maxUses: 1 }) { id }
               }`,
              { w: second.workspaceId },
            );
            expect(invitation.errors).toBeUndefined();
            const restricted = await callIndex<{
              createProject: { driveId: string };
            }>(
              { url },
              owner,
              `mutation ($w: PHID!) { createProject(input: {workspaceId:$w, key:"VAULT",name:"Vault",restricted:true}){projectId driveId} }`,
              { w: second.workspaceId },
            );
            expect(restricted.errors).toBeUndefined();
            await legacyIssue(stack, reactor, second);
            const inactive = await callIndex(
              { url },
              owner,
              `mutation { addMembership(input:{workspaceId:"ws-left",driveId:"d-left",name:"Left",slug:"left",ownerUrl:"https://previous.example"}) { address } removeMembership(workspaceId:"ws-left"){address} }`,
            );
            expect(inactive.errors).toBeUndefined();
            await waitForDeviceAccess(url, owner, oldDevice.appKey, [
              first.driveId,
              second.driveId,
              restricted.data!.createProject.driveId,
            ]);
            await expectDataIntact(stack, first);
            return {
              first,
              other: await unrelatedDrive(stack, reactor),
            };
          });
          const read = async (stack: DesktopStack) => {
            await expectDataIntact(stack, seeded.first);
            const data = await inventory(stack, reactor);
            expect(data[seeded.other.drive]).toMatchObject({
              doc: {
                documentType: "powerhouse/reactor-drive",
                meta: { preferredEditor: "external-editor" },
              },
              edges: expect.arrayContaining([
                expect.objectContaining({ targetId: seeded.other.group }),
              ]) as unknown,
            });
            expect(data[seeded.other.group]).toMatchObject({
              doc: { documentType: "powerhouse/reactor-group" },
            });
            return data;
          };
          await seedPendingWork(dataDir, seeded.first);
          const baseline = await run(tag, dataDir, read);
          const stored = await storedInventory(dataDir);
          expect(stored.install.count).toBe(1);
          expect(stored.identity.count).toBe(1);
          expect(stored.attachments.count).toBeGreaterThan(0);
          expect(stored.invites.count).toBe(1);
          expect(stored.agent_calls.count).toBe(1);
          expect(stored.agent_external_refs.count).toBe(1);
          expect(stored.github_issue_links.count).toBe(1);
          expect(stored.attachment_links.count).toBe(1);
          expect(stored.plan_numbers.count).toBe(1);
          expect(stored.Operation.count).toBeGreaterThan(0);
          expect(stored.attachment.count).toBeGreaterThan(0);
          expect(stored.issue_numbers.count).toBeGreaterThanOrEqual(4);
          expect(stored.devices.count).toBeGreaterThan(0);
          expect(stored["read.DocumentPermission"].count).toBeGreaterThan(0);
          expect(stored["read.DocumentProtection"].count).toBeGreaterThan(0);
          expect(stored.grants.count).toBe(
            stored["read.DocumentPermission"].count,
          );
          expect(stored.sync_remotes.count).toBe(1);
          expect(stored.sync_cursors.count).toBeGreaterThan(0);
          expect(stored.sync_dead_letters.count).toBe(1);
          expect(stored.push_queue.count).toBe(1);
          expect(stored.prepared_writes.count).toBe(1);
          cpSync(dataDir, snapshot, {
            recursive: true,
            errorOnExist: true,
            force: false,
          });
          const stages: Record<string, typeof stored> = { original: stored };
          async function compareStage(name: string, profile: string) {
            const current = await storedInventory(profile);
            expect(current, name).toEqual(stored);
            stages[name] = current;
          }
          for (let attempt = 0; attempt < 3; attempt++) {
            expect(await run("candidate", dataDir, read)).toEqual(baseline);
            await compareStage(
              attempt === 0 ? "upgrade" : "restart" + attempt,
              dataDir,
            );
          }
          // The automatic independent restore point must still be available
          // after the runner has retired previous/.
          const recovery = path.join(dataDir, "issueyard-recovery");
          // upgrades.json lists the recovery points that upgrades made.
          const points = readdirSync(recovery).filter(
            (name) => name !== "upgrades.json",
          );
          expect(points).toHaveLength(1);
          cpSync(
            path.join(recovery, points[0], ".ph"),
            path.join(rollback, ".ph"),
            { recursive: true, errorOnExist: true, force: false },
          );
          await compareStage("checkpoint", rollback);
          expect(await run(tag, rollback, read)).toEqual(baseline);
          await compareStage("checkpointRollback", rollback);
          // Rehearse the independent, pre-start profile snapshot too.
          expect(await run(tag, snapshot, read)).toEqual(baseline);
          await compareStage("independentRollback", snapshot);
          await checkBackupComparison(path.join(recovery, points[0]), dataDir);

          // Keep both exercised backup copies intact. Alter only the upgrade
          // fixture. A rejected peer must not take the rest of the app down.
          await missingOperationContext(dataDir);
          const pending = await storedInventory(dataDir);
          expect(pending.sync_dead_letters).not.toEqual(
            stored.sync_dead_letters,
          );
          expect(pending.sync_dead_letters.count).toBe(1);
          expect(await run("candidate", dataDir, read)).toEqual(baseline);
          // Optional evidence for these generated fixtures only. Store no
          // document IDs, operation payloads, key material or database rows.
          const output = process.env.ISSUEYARD_RELEASE_REPORT_DIR;
          if (output) {
            writeFileSync(
              path.join(output, tag + ".inventory.json"),
              JSON.stringify({ tag, stages }, null, 2) + "\n",
              { flag: "wx", mode: 0o600 },
            );
          }
        } finally {
          await renown.stop();
          for (const dir of [dataDir, snapshot, rollback])
            rmSync(dir, { recursive: true, force: true });
        }
      },
      300_000,
    );
  },
);
