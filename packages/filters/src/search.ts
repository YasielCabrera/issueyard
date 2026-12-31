/**
 * The search text of 06 "Search", as the degraded server search reads it:
 * words and `"quoted phrases"` must all appear, and a leading `-` excludes
 * one. In degraded mode the server returns no marks, and the client marks
 * the hits with `markTerms`.
 */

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
