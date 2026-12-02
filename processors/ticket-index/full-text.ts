/**
 * Whether the read model has full-text search (`tsvector`), probed once when
 * the index migrates. Without it the index keeps no `tickets.search` column
 * and the subgraph searches in the degraded mode of 06 "Degraded search".
 */
import { sql, type Kysely } from "kysely";

let available = true;

export function fullTextAvailable(): boolean {
  return available;
}

export async function probeFullText(db: Kysely<any>): Promise<boolean> {
  try {
    await sql`select to_tsvector('simple', 'probe')`.execute(db);
    available = true;
  } catch {
    available = false;
  }
  return available;
}
