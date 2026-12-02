import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHeading, sections } from "./markdown.ts";

export const SPECS_DIR = "docs/specs";

export type CriterionClass = "automated" | "manual" | "staging";

export type Criterion = {
  id: string;
  spec: string;
  file: string;
  number: number;
  line: number;
  milestone: number;
  class: CriterionClass;
  text: string;
};

export type Specs = { criteria: Criterion[]; problems: string[] };

const ACCEPTANCE_HEADING = /^(?:\d+\.\s+)?Acceptance criteria$/;
const ITEM = /^(\d+)\.\s+(.*)$/;
// M10 is the tuning pass after M9 (see TUNING_MILESTONE in milestone.ts).
const TAGS = /^\[M(\d|10)\](?:\[(manual|staging)\])?\s+(\S.*)$/;

export function specNumber(file: string): string | null {
  return /^(\d{2})-[^/]*\.md$/.exec(file)?.[1] ?? null;
}

/**
 * The numbered items at the start of a line under an "Acceptance criteria"
 * heading. Numbered headings, nested lists and items in code blocks are not
 * criteria.
 */
export function parseSpec(file: string, text: string): Specs {
  const spec = specNumber(file);
  const criteria: Criterion[] = [];
  const problems: string[] = [];
  const numbers = new Set<number>();

  for (const section of sections(text)) {
    if (!ACCEPTANCE_HEADING.test(section.title)) continue;
    const body = section.body;
    body.forEach((line, index) => {
      const item = ITEM.exec(line.text);
      if (!item) return;
      const where = `${file}:${line.number}`;
      const number = Number(item[1]);
      let text = item[2];
      for (let j = index + 1; j < body.length; j++) {
        const next = body[j];
        const contiguous = next.number === body[j - 1].number + 1;
        if (!contiguous || !next.text.trim()) break;
        if (ITEM.test(next.text) || parseHeading(next.text)) break;
        text += ` ${next.text.trim()}`;
      }
      if (!spec) {
        problems.push(
          `${where}: a criterion in a spec whose file name has no two-digit number, so it has no id`,
        );
        return;
      }
      if (numbers.has(number)) {
        problems.push(`${where}: AC ${spec}-${number} is numbered twice`);
        return;
      }
      numbers.add(number);
      const tags = TAGS.exec(text);
      if (!tags) {
        problems.push(
          `${where}: AC ${spec}-${number} doesn't start with a milestone tag such as [M1], [M8][manual] or [M3][staging]`,
        );
        return;
      }
      criteria.push({
        id: `AC ${spec}-${number}`,
        spec,
        file,
        number,
        line: line.number,
        milestone: Number(tags[1]),
        class: (tags[2] as CriterionClass | undefined) ?? "automated",
        text: tags[3],
      });
    });
  }
  return { criteria, problems };
}

export function readSpecs(root: string): Specs {
  const dir = join(root, SPECS_DIR);
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const result: Specs = { criteria: [], problems: [] };
  for (const name of files) {
    const parsed = parseSpec(name, readFileSync(join(dir, name), "utf8"));
    result.criteria.push(...parsed.criteria);
    result.problems.push(...parsed.problems);
  }
  return result;
}

export function readSpec(
  root: string,
  spec: string,
): { file: string; text: string } | null {
  const dir = join(root, SPECS_DIR);
  const file = readdirSync(dir).find((name) => specNumber(name) === spec);
  return file ? { file, text: readFileSync(join(dir, file), "utf8") } : null;
}
