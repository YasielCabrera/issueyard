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

/** The tsquery of 06 "Search": prefix words AND-ed, quoted phrases, `-word` excluded. */
export function tsQuery(text: string): string | null {
  const terms: string[] = [];
  const clean = (word: string) =>
    word.toLowerCase().replace(/[^\p{L}\p{N}_]/gu, "");
  for (const match of text.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    if (match[2] !== undefined) {
      const words = match[2].split(/\s+/).map(clean).filter(Boolean);
      if (words.length)
        terms.push(`${match[1] ? "!" : ""}(${words.join(" <-> ")})`);
    } else {
      const word = clean(match[4]);
      if (word) terms.push(match[3] ? `!${word}` : `${word}:*`);
    }
  }
  return terms.length ? terms.join(" & ") : null;
}
