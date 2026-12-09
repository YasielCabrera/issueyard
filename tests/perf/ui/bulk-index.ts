// Fills the index of a stopped desktop stack to the sizes of 06 "Performance
// budgets": 2,000 tickets in one project with 1,500 in Done, and 10,000
// across 8 projects. 06 records that building 10,000 ticket documents takes
// longer than 30 minutes (Q24), far past the perf job, and every view the
// browser budgets time reads the index, not the documents. So the bulk
// tickets are index rows: each a copy of one real ticket's rows in
// `tickets`, `ticket_keys`, `ticket_search_text` and `status_history`, with
// its own id, number, title, status and sort key. The tickets the drop and
// the side panel use are real documents (./world.ts).
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";

export type BulkProject = {
  projectId: string;
  key: string;
  /** Rows to add per status name, in addition to the real tickets. */
  perStatus: Record<string, number>;
};

/** Words for titles, so search finds a few hundred tickets for one word and one for two. */
const WORDS = [
  "sync",
  "label",
  "board",
  "palette",
  "cycle",
  "invite",
  "export",
  "token",
  "drive",
  "avatar",
  "filter",
  "comment",
  "webhook",
  "upload",
  "timeline",
  "search",
  "archive",
  "theme",
  "badge",
  "shortcut",
];
const VERBS = ["Fix", "Speed up", "Polish", "Document", "Test", "Rework"];

/** The title the bulk row `n` of a project gets. */
export function bulkTitle(key: string, n: number): string {
  return `${VERBS[n % VERBS.length]} the ${WORDS[n % WORDS.length]} ${WORDS[(n * 7 + 3) % WORDS.length]} of ${key} ${n}`;
}

/** The read model's folder in a desktop stack's data dir (hosts/desktop/host.js). */
export const readStorage = (dataDir: string) =>
  path.join(dataDir, ".ph", "read-storage");

/**
 * Copies `template`'s index rows once per bulk ticket. Run it while the
 * stack is stopped: one PGlite folder takes one process.
 */
export async function bulkLoadIndex(
  dataDir: string,
  template: string,
  projects: BulkProject[],
): Promise<{ added: number; ms: number }> {
  const start = performance.now();
  const db = await PGlite.create(readStorage(dataDir));
  try {
    const { rows } = await db.query<{ schema: string }>(
      `select table_schema as schema from information_schema.columns where table_name = 'tickets' and column_name = 'status_category'`,
    );
    if (rows.length !== 1)
      throw new Error(`Expected one ticket index schema, found ${rows.length}`);
    const schema = `"${rows[0].schema}"`;
    const { rows: search } = await db.query(
      `select 1 from information_schema.columns where table_schema = $1 and table_name = 'tickets' and column_name = 'search'`,
      [rows[0].schema],
    );
    let added = 0;
    await db.transaction(async (tx) => {
      for (const project of projects) {
        const { rows: top } = await tx.query<{ max: number }>(
          `select coalesce(max(number), 0) as max from ${schema}.tickets where project_id = $1`,
          [project.projectId],
        );
        let number = Number(top[0].max);
        for (const [statusName, count] of Object.entries(project.perStatus)) {
          if (count === 0) continue;
          const { rows: status } = await tx.query<{
            id: string;
            category: string;
          }>(
            `select id, category from ${schema}.statuses where project_id = $1 and name = $2`,
            [project.projectId, statusName],
          );
          if (!status.length)
            throw new Error(`${project.key} has no status "${statusName}"`);
          const titles = Array.from({ length: count }, (_, i) =>
            bulkTitle(project.key, number + 1 + i),
          );
          // One JSON object of overrides per new ticket; jsonb_populate_record
          // lays it over the template's row of each table, which ignores the
          // keys it has no column for.
          const overrides = `
            select jsonb_build_object(
              'id', 'perf-' || $1 || '-' || (${number} + i),
              'ticket_id', 'perf-' || $1 || '-' || (${number} + i),
              'project_id', $2::text,
              'number', ${number} + i,
              'key', $1 || '-' || (${number} + i),
              'title', ($5::text[])[i],
              'status_id', $3::text,
              'status_category', $4::text,
              'category', $4::text,
              'sort_key', 'b' || lpad(i::text, 6, '0'),
              'priority', (array['URGENT','HIGH','MEDIUM','LOW','NONE'])[1 + i % 5],
              'updated_at', now() - make_interval(mins => ${number} + i),
              'entered_at', now() - make_interval(mins => ${number} + i)
            ) as o
            from generate_series(1, ${count}) i`;
          const params = [
            project.key,
            project.projectId,
            status[0].id,
            status[0].category,
            titles,
          ];
          for (const [table, key] of [
            ["tickets", "id"],
            ["ticket_keys", "ticket_id"],
            ["ticket_search_text", "ticket_id"],
            ["status_history", "ticket_id"],
          ] as const)
            await tx.query(
              `insert into ${schema}.${table} select (jsonb_populate_record(t, o.o)).* from ${schema}.${table} t, (${overrides}) o where t.${key} = '${template}'`,
              params,
            );
          number += count;
          added += count;
        }
      }
      if (search.length)
        await tx.query(
          `update ${schema}.tickets set search = setweight(to_tsvector('simple', coalesce(key, '') || ' ' || title), 'A') where id like 'perf-%'`,
        );
    });
    await db.query("analyze");
    return { added, ms: Math.round(performance.now() - start) };
  } finally {
    await db.close();
  }
}
