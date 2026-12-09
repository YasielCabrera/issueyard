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
  // A word keeps its inner punctuation as a quoted lexeme, so `to_tsquery`
  // splits it the way `to_tsvector` split the indexed text (`TL-42` is `tl`
  // then the integer `-42`).
  const lexeme = (word: string) => {
    const trimmed = word
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, "");
    if (!trimmed) return null;
    return /^[\p{L}\p{N}_]+$/u.test(trimmed)
      ? trimmed
      : `'${trimmed.replace(/[\\']/g, (c) => c + c)}'`;
  };
  for (const match of text.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    if (match[2] !== undefined) {
      const words = match[2]
        .split(/\s+/)
        .map(lexeme)
        .filter((word) => word !== null);
      if (words.length)
        terms.push(`${match[1] ? "!" : ""}(${words.join(" <-> ")})`);
    } else {
      const word = lexeme(match[4]);
      if (word) terms.push(match[3] ? `!${word}` : `${word}:*`);
    }
  }
  return terms.length ? terms.join(" & ") : null;
}
