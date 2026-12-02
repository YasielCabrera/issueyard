/**
 * The search text of 06 "Search", as both the degraded server search and
 * the client read it: words and `"quoted phrases"` must all appear, and a
 * leading `-` excludes one. In degraded mode the server returns no marks,
 * and the client marks the hits with `markHits`.
 */

export const MARK_START = "";
export const MARK_END = "";

export type SearchTerms = {
  /** Lowercased words and phrases that must each appear. */
  required: string[];
  /** Lowercased words and phrases that must not appear. */
  excluded: string[];
};

export function parseSearch(text: string): SearchTerms {
  const terms: SearchTerms = { required: [], excluded: [] };
  for (const match of text.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    const negated = (match[1] ?? match[3]) === "-";
    const term = (match[2] ?? match[4]).trim().toLowerCase();
    if (!term || term === "-") continue;
    (negated ? terms.excluded : terms.required).push(term);
  }
  return terms;
}

/** The text with every case-insensitive occurrence of a required term marked. */
export function markHits(text: string, query: string): string {
  const terms = parseSearch(query).required.filter(Boolean);
  if (terms.length === 0) return text;
  const lower = text.toLowerCase();
  const marked = new Array<boolean>(text.length).fill(false);
  for (const term of terms)
    for (
      let at = lower.indexOf(term);
      at !== -1;
      at = lower.indexOf(term, at + 1)
    )
      marked.fill(true, at, at + term.length);
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (marked[i] && !marked[i - 1]) out += MARK_START;
    out += text[i];
    if (marked[i] && !marked[i + 1]) out += MARK_END;
  }
  return out;
}

/** A plain excerpt of about `width` characters around the first required term. */
export function excerpt(text: string, query: string, width = 160): string {
  const lower = text.toLowerCase();
  const first = parseSearch(query)
    .required.map((term) => lower.indexOf(term))
    .filter((at) => at >= 0)
    .sort((a, b) => a - b)[0];
  if (text.length <= width || first === undefined) return text.slice(0, width);
  const start = Math.max(0, Math.min(first - width / 4, text.length - width));
  return text.slice(start, start + width);
}
