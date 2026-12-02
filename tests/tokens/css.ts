// Reads the token declarations of the two stylesheets and the token tables
// of docs/specs/12-design-system.md, which the tests compare.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const root = join(import.meta.dirname, "../..");
export const read = (path: string) => readFileSync(join(root, path), "utf8");

export type Declarations = Map<string, string>;

const withoutComments = (css: string) =>
  css.replaceAll(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties declared in every top-level block with `selector`. */
export function declarationsOf(css: string, selector: string): Declarations {
  const found: Declarations = new Map();
  const source = withoutComments(css);
  const head = new RegExp(
    `(^|\\n)${selector.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}\\s*\\{`,
    "g",
  );
  for (const match of source.matchAll(head)) {
    const start = match.index + match[0].length;
    const body = source.slice(start, source.indexOf("}", start));
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      found.set(name, normalize(value));
    }
  }
  return found;
}

/** One spelling for a CSS value: single spaces, `0.5` for `.5`. */
export function normalize(value: string) {
  return value
    .trim()
    .replaceAll(/\s+/g, " ")
    .replaceAll("( ", "(")
    .replaceAll(" )", ")")
    .replaceAll(/(^|[^\d.])\.(\d)/g, "$10.$2");
}

export type TokenRow = {
  token: string;
  light: string;
  dark: string;
  tailwind?: string;
};

/** The rows of the first table under `heading` in spec 12. */
export function specTable(heading: string): string[][] {
  const spec = read("docs/specs/12-design-system.md");
  const at = spec.indexOf(`\n${heading}\n`);
  if (at === -1) {
    throw new Error(`spec 12 has no heading ${heading}`);
  }
  const lines = spec.slice(at).split("\n");
  const first = lines.findIndex((line) => line.startsWith("|"));
  const rows: string[][] = [];
  for (const line of lines.slice(first + 2)) {
    if (!line.startsWith("|")) {
      break;
    }
    rows.push(
      line
        .slice(1, -1)
        .split(" | ")
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

/** A table cell's code spans: `` `--a` / `b` `` gives ["--a", "b"]. */
export const codeSpans = (cell: string) =>
  [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
