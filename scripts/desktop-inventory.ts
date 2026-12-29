// Inspect only copies made while the entire stack is stopped. GraphQL
// intentionally hides unreadable documents and operations on other branches.
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { tmpdir } from "node:os";

// Ignore routine cache activity and the changing health of a sync connection.
// Keep every operation column, including the original envelope and signature.
const history = {
  Document: ["updatedAt"],
  Operation: [],
  Keyframe: [],
  operation_index_operations: [],
  DocumentSnapshot: ["lastUpdatedAt"],
  DocumentRelationship: ["updatedAt"],
  DocumentProtection: ["updatedAt"],
  DocumentPermission: ["updatedAt"],
  OperationUserPermission: [],
  SlugMapping: ["updatedAt"],
  WriteIdentity: ["updatedAtUtcIso"],
  document_collections: [],
  document_purges: [],
  group_references: [],
  sync_dead_letters: [],
  sync_holds: [],
  sync_cursors: ["last_synced_at_utc_ms", "updated_at"],
  sync_received_markers: [],
  sync_purge_refusals: [],
  sync_remotes: [
    "updated_at",
    "peer_manifest",
    "peer_manifest_at_utc_ms",
    ...["push", "pull"].flatMap((direction) =>
      [
        "state",
        "last_success_utc_ms",
        "last_failure_utc_ms",
        "failure_count",
      ].map((suffix) => `${direction}_${suffix}`),
    ),
  ],
};

const privateRecords = {
  // The permission service stores the live grants in the read store.
  // Keep both copies. The Reactor schema can have empty tables of the
  // same name, even for a protected drive with several active grants.
  DocumentPermission: ["updatedAt"],
  DocumentProtection: ["updatedAt"],
  OperationUserPermission: [],
  grants: [],
  protection: [],
  readable_documents: [],
  attachment: ["last_accessed_at_utc"],
  attachment_reference: [],
  attachment_reservation: [],
  attachment_links: [],
  devices: [],
  replicas: [],
  invites: [],
  workspaces: ["head_operation_index"],
  workspace_creations: [],
  workspace_moves: [],
  key_reservations: [],
  slug_reservations: [],
  issue_numbers: [],
  allocator_claims: [],
  plan_numbers: [],
  project_counters: [],
  plan_counters: [],
  notifications: [],
  agent_calls: [],
  agent_external_refs: [],
  agent_pairings: [],
  prepared_writes: [],
  automation_adoptions: [],
  automation_claims: [],
  automation_parents: [],
  automation_pr_events: [],
  github_grants: [],
  github_secrets: [],
  repository_bindings: [],
  repository_cursors: [],
  repository_deliveries: [],
  repository_runs: [],
  repository_status_holds: [],
  github_issue_cursors: [],
  github_issue_links: [],
  comment_map: [],
  pr_pass_buffer: [],
  push_queue: [],
};

type Inventory = Record<string, { count: number; digest: string }>;

async function inspect(
  profile: string,
  name: string,
  fields: Record<string, string[]>,
  graph: Graph,
): Promise<Inventory> {
  const dir = mkdtempSync(path.join(tmpdir(), "issueyard-store-audit-"));
  try {
    cpSync(path.join(profile, ".ph", name), dir, { recursive: true });
    const db = await PGlite.create(dir);
    try {
      const items: Inventory = {};
      if (name === "reactor-storage") await readGraph(db, graph);
      for (const [table, ignore] of Object.entries(fields)) {
        const key =
          name === "read-storage" && Object.hasOwn(history, table)
            ? `read.${table}`
            : table;
        // Some read model schemas have generated names. Resolve them in the
        // database so a missing table or a second copy fails the comparison.
        const { rows: matches } = await db.query<{ qualified: string }>(
          `SELECT format('%I.%I', table_schema, table_name) AS qualified
             FROM information_schema.tables
            WHERE table_name = $1 AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
          [table],
        );
        // The creation journal first shipped with the drive editor. A
        // pre-editor profile and a new empty journal have the same contents.
        if (matches.length === 0 && table === "workspace_creations") {
          items[key] = { count: 0, digest: createHash("sha256").digest("hex") };
          continue;
        }
        if (matches.length !== 1)
          throw new Error(
            `Expected one ${name} table for ${table}, found ${matches.length}`,
          );
        const qualified = matches[0].qualified;
        if (table === "workspaces")
          graph.index = (
            await db.query<Pair>(
              `SELECT id AS "workspaceId", drive_id AS "driveId" FROM ${qualified}`,
            )
          ).rows;
        // Hash inside the disposable store. Even large attachment metadata
        // and signed operation envelopes never enter the operator's report.
        const { rows } = await db.query<{ value: string }>(
          `SELECT encode(sha256(convert_to((to_jsonb(t) - $1::text[])::text, 'UTF8')), 'hex') AS value FROM ${qualified} t`,
          [ignore],
        );
        // Sort independently of query plans. Expose no keys or attachments
        // when Vitest prints a mismatch.
        const digest = createHash("sha256");
        for (const row of rows.map(({ value }) => value).sort()) {
          digest.update(row).update("\n");
        }
        items[key] = { count: rows.length, digest: digest.digest("hex") };
      }
      return items;
    } finally {
      await db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Pair = { workspaceId: string; driveId: string };
type AttachmentIndex = {
  appliedThrough: number | null;
  lastPlan: number | null;
  head: number | null;
};
export type Graph = {
  roots: string[];
  drives: string[];
  relations: Pair[];
  memberships: (Pair & { inactive: boolean })[];
  index: Pair[];
  attachmentIndex?: AttachmentIndex;
};

async function readGraph(db: PGlite, graph: Graph) {
  // An upgrade can legitimately unblock a read model. Report its progress
  // separately from the stored records whose contents must match.
  graph.attachmentIndex = (
    await db.query<AttachmentIndex>(`
      SELECT (SELECT "lastOrdinal" FROM reactor."ViewState"
              WHERE "readModelId" = 'attachment-reference-read-model') AS "appliedThrough",
             max(ordinal) FILTER (WHERE "documentType" = 'issueyard/plan') AS "lastPlan",
             max(ordinal) AS head
        FROM reactor.operation_index_operations`)
  ).rows[0];
  const snapshots = `FROM reactor."DocumentSnapshot"
    WHERE scope = 'global' AND branch = 'main' AND NOT "isDeleted"`;
  const { rows } = await db.query<{ id: string; type: string }>(
    `SELECT "documentId" AS id, "documentType" AS type ${snapshots}
     AND "documentType" IN ('issueyard/workspace','powerhouse/reactor-drive','powerhouse/document-drive')`,
  );
  for (const { id, type } of rows) {
    if (type === "issueyard/workspace") graph.roots.push(id);
    else graph.drives.push(id);
  }
  graph.relations = (
    await db.query<Pair>(
      `SELECT DISTINCT "targetId" AS "workspaceId", "sourceId" AS "driveId"
     FROM reactor."DocumentRelationship"
     WHERE "relationshipType" IN ('drive/child','child')
       AND "targetId" IN (SELECT "documentId" ${snapshots} AND "documentType" = 'issueyard/workspace')`,
    )
  ).rows;
  graph.memberships = (
    await db.query<Pair & { inactive: boolean }>(
      `SELECT m->>'workspaceId' AS "workspaceId", m->>'driveId' AS "driveId",
            (m->>'leftAt') IS NOT NULL AS inactive
       FROM (SELECT content::jsonb AS account ${snapshots} AND "documentType" = 'issueyard/account') a
       CROSS JOIN LATERAL jsonb_array_elements(a.account->'memberships') m`,
    )
  ).rows;
}

export function checkGraph(graph: Graph) {
  const conflicts: {
    reason: string;
    workspaceId: string;
    driveIds: string[];
  }[] = [];
  const drives = new Set(graph.drives);
  const workspaces = new Set(graph.roots);
  const rootsByDrive = new Map<string, Set<string>>();
  const parents = new Map<string, Set<string>>();
  for (const { workspaceId, driveId } of graph.relations) {
    if (!rootsByDrive.has(driveId)) rootsByDrive.set(driveId, new Set());
    if (!parents.has(workspaceId)) parents.set(workspaceId, new Set());
    rootsByDrive.get(driveId)!.add(workspaceId);
    parents.get(workspaceId)!.add(driveId);
  }
  for (const workspaceId of workspaces) {
    const driveIds = [...(parents.get(workspaceId) ?? [])].sort();
    if (driveIds.length !== 1 || !drives.has(driveIds[0])) {
      conflicts.push({
        reason: "missing or ambiguous parent",
        workspaceId,
        driveIds,
      });
    } else if (rootsByDrive.get(driveIds[0])!.size !== 1) {
      conflicts.push({ reason: "shared primary drive", workspaceId, driveIds });
    }
  }
  const mismatch = ({ workspaceId, driveId }: Pair) =>
    !parents.get(workspaceId)?.has(driveId);
  // An account may include hosted organizations intentionally left unattached.
  // Report them separately. Neither absence nor an index discrepancy proves a deletion.
  const active = graph.memberships.filter((row) => !row.inactive);
  const unattached = active.filter(
    (row) => !workspaces.has(row.workspaceId) && !drives.has(row.driveId),
  );
  const disagreements = active.filter(
    (row) =>
      mismatch(row) &&
      (workspaces.has(row.workspaceId) || drives.has(row.driveId)),
  );
  const indexed = new Set(graph.index.map((row) => row.workspaceId));
  const missingIndex = graph.roots.filter((id) => !indexed.has(id));
  const wrongIndex = graph.index.filter(mismatch);
  return {
    drives: drives.size,
    workspaces: workspaces.size,
    primaryDrives: graph.relations,
    active: active.length,
    inactive: graph.memberships.length - active.length,
    unattached,
    conflicts,
    disagreements,
    missingIndex,
    wrongIndex,
    needsReview: !!(
      conflicts.length ||
      disagreements.length ||
      wrongIndex.length ||
      missingIndex.length
    ),
  };
}

export async function inspectDesktopStores(profile: string) {
  const graph: Graph = {
    roots: [],
    drives: [],
    relations: [],
    memberships: [],
    index: [],
  };
  const records: Inventory = {
    ...(await inspect(profile, "reactor-storage", history, graph)),
    ...(await inspect(profile, "read-storage", privateRecords, graph)),
  };
  return {
    records,
    report: { ...checkGraph(graph), attachmentIndex: graph.attachmentIndex },
  };
}
