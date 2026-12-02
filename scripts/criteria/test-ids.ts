import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "./ast.ts";
import { isTestFile, listFiles } from "./files.ts";

export type TestReference = { id: string; file: string; line: number };

export type TestReferences = {
  references: TestReference[];
  problems: string[];
};

const ID = /\bAC (\d{2})-([1-9]\d*)\b/g;
const ID_LIKE = /\bAC\s*\d+\s*-\s*\d+\b/g;

/**
 * The criterion ids that the line comments of one test file name, such as
 * `// AC 05-12` or `// AC 16-2, AC 16-3`. Ids in strings and block comments
 * don't count.
 */
export function testReferencesIn(file: string, source: string): TestReferences {
  const parsed = parse(file, source);
  const result: TestReferences = { references: [], problems: [] };
  for (const comment of parsed.comments) {
    if (comment.type !== "Line") {
      continue;
    }
    const line = parsed.lineAt(comment.start);
    const ids = [...comment.value.matchAll(ID)].map(
      (m) => `AC ${m[1]}-${m[2]}`,
    );
    result.references.push(...ids.map((id) => ({ id, file, line })));
    const idLike = [...comment.value.matchAll(ID_LIKE)].length;
    if (idLike > ids.length) {
      result.problems.push(
        `${file}:${line}: "${comment.value.trim()}" is not a test id; write it as AC <two-digit spec>-<number>, for example AC 05-12`,
      );
    }
  }
  return result;
}

/** Every test file (`*.test.*`, `*.spec.*`) in the repository outside node_modules, dist, .ph, .git and coverage. */
export function findTestReferences(root: string): TestReferences {
  const result: TestReferences = { references: [], problems: [] };
  for (const file of listFiles(root, isTestFile)) {
    const found = testReferencesIn(
      file,
      readFileSync(join(root, file), "utf8"),
    );
    result.references.push(...found.references);
    result.problems.push(...found.problems);
  }
  return result;
}
