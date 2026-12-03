// Search hits marked in titles and snippets (06 "Search"). The index puts
// U+E000 and U+E001 around each hit; in degraded search it returns no marks
// and the client marks the query's words itself (06 "Degraded search").

export type Segment = { text: string; hit: boolean };

const START = "";
const END = "";

/** Splits text the index marked into plain and hit segments. */
export function parseMarked(marked: string): Segment[] {
  const segments: Segment[] = [];
  let hit = false;
  let text = "";
  for (const char of marked) {
    if (char !== START && char !== END) {
      text += char;
      continue;
    }
    if (text) segments.push({ text, hit });
    text = "";
    hit = char === START;
  }
  if (text) segments.push({ text, hit });
  return segments;
}

/** The terms a query matches: words and quoted phrases, without `-word` exclusions. */
export function searchTerms(query: string): string[] {
  const terms: string[] = [];
  for (const match of query.matchAll(/"([^"]+)"|(\S+)/g)) {
    const term = (match[1] ?? match[2]).trim();
    if (!term || (!match[1] && term.startsWith("-"))) continue;
    terms.push(term.toLowerCase());
  }
  return terms;
}

/** Marks every case-insensitive occurrence of the query's terms in `text`. */
export function markTerms(text: string, query: string): Segment[] {
  const terms = searchTerms(query);
  const lower = text.toLowerCase();
  const hits = new Array<boolean>(text.length).fill(false);
  for (const term of terms) {
    for (
      let at = lower.indexOf(term);
      at !== -1;
      at = lower.indexOf(term, at + 1)
    )
      hits.fill(true, at, at + term.length);
  }
  const segments: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = segments.at(-1);
    if (last && last.hit === hits[i]) last.text += text[i];
    else segments.push({ text: text[i], hit: hits[i] });
  }
  return segments;
}

/** Text with its hits marked: the index's marks, else the query's terms. */
export function Hits(props: {
  text: string;
  marked?: string | null;
  query?: string;
  className?: string;
}) {
  const segments = props.marked
    ? parseMarked(props.marked)
    : props.query
      ? markTerms(props.text, props.query)
      : [{ text: props.text, hit: false }];
  return (
    <span className={props.className}>
      {segments.map((segment, i) =>
        segment.hit ? (
          <mark
            key={i}
            className="rounded-sm bg-secondary px-px text-secondary-foreground"
          >
            {segment.text}
          </mark>
        ) : (
          segment.text
        ),
      )}
    </span>
  );
}
