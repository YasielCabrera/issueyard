export type Line = { number: number; text: string };

export type Section = {
  level: number;
  title: string;
  line: number;
  body: Line[];
};

export type Table = {
  header: string[];
  rows: { line: number; cells: string[] }[];
};

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** The lines outside fenced code blocks, numbered from 1. */
export function proseLines(text: string): Line[] {
  const lines: Line[] = [];
  let fence: string | null = null;
  text.split("\n").forEach((raw, index) => {
    const text = raw.replace(/\r$/, "");
    const marker = FENCE.exec(text)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null;
      }
    } else if (marker) {
      fence = marker;
    } else {
      lines.push({ number: index + 1, text });
    }
  });
  return lines;
}

export function parseHeading(
  text: string,
): { level: number; title: string } | null {
  const match = HEADING.exec(text);
  return match ? { level: match[1].length, title: match[2] } : null;
}

/** Every heading with the lines up to the next heading of the same or a higher level. */
export function sections(text: string): Section[] {
  const lines = proseLines(text);
  const result: Section[] = [];
  lines.forEach((line, index) => {
    const heading = parseHeading(line.text);
    if (!heading) {
      return;
    }
    const body: Line[] = [];
    for (const next of lines.slice(index + 1)) {
      const nested = parseHeading(next.text);
      if (nested && nested.level <= heading.level) {
        break;
      }
      body.push(next);
    }
    result.push({ ...heading, line: line.number, body });
  });
  return result;
}

function splitRow(text: string): string[] {
  const cells = text
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/);
  return cells.map((cell) => cell.trim());
}

const SEPARATOR = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

export function tables(lines: Line[]): Table[] {
  const result: Table[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const isHeader =
      lines[i].text.trimStart().startsWith("|") &&
      lines[i + 1].number === lines[i].number + 1 &&
      SEPARATOR.test(lines[i + 1].text.trim());
    if (!isHeader) {
      continue;
    }
    const table: Table = { header: splitRow(lines[i].text), rows: [] };
    let j = i + 2;
    while (
      j < lines.length &&
      lines[j].number === lines[j - 1].number + 1 &&
      lines[j].text.trimStart().startsWith("|")
    ) {
      table.rows.push({
        line: lines[j].number,
        cells: splitRow(lines[j].text),
      });
      j++;
    }
    result.push(table);
    i = j - 1;
  }
  return result;
}

export function codeSpans(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
}
