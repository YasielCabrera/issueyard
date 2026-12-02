import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type AstNode, child, parse, stringValue, walk } from "./ast.ts";
import type { CheckResult } from "./check.ts";
import { isTestFile, listFiles } from "./files.ts";

const TEXT_ATTRIBUTES = new Set(["title", "placeholder", "alt", "aria-label"]);

/** The string literals an expression can evaluate to: `"a"`, `` `a` ``, `x ? "a" : "b"`, `x || "a"`. */
function literals(node: AstNode | null): string[] {
  if (!node) {
    return [];
  }
  const value = stringValue(node);
  if (value !== null) {
    return [value];
  }
  if (node.type === "ConditionalExpression") {
    return [
      ...literals(child(node, "consequent")),
      ...literals(child(node, "alternate")),
    ];
  }
  if (node.type === "LogicalExpression") {
    return [
      ...literals(child(node, "left")),
      ...literals(child(node, "right")),
    ];
  }
  return [];
}

function tooLong(text: string): boolean {
  return text.replaceAll(/\s+/g, " ").trim().length > 1;
}

function quote(text: string): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  return JSON.stringify(flat.length > 40 ? `${flat.slice(0, 40)}…` : flat);
}

/** The user-visible literals of one `.tsx` file, as failure messages. */
export function jsxLiteralsIn(file: string, source: string): string[] {
  const parsed = parse(file, source);
  const failures: string[] = [];
  const fail = (offset: number, what: string) =>
    failures.push(
      `${file}:${parsed.lineAt(offset)}: ${what}; import the text from ui/strings/en.ts`,
    );

  walk(parsed.program, (node, parent) => {
    const inChildren =
      parent?.type === "JSXElement" || parent?.type === "JSXFragment";
    if (node.type === "JSXText" && tooLong(node.value as string)) {
      const raw = node.raw as string;
      fail(
        node.start + raw.length - raw.trimStart().length,
        `JSX text ${quote(raw)}`,
      );
    } else if (node.type === "JSXExpressionContainer" && inChildren) {
      for (const text of literals(child(node, "expression"))) {
        if (tooLong(text)) {
          fail(node.start, `JSX string literal ${quote(text)}`);
        }
      }
    } else if (node.type === "JSXAttribute") {
      const name = child(node, "name");
      const attribute =
        name?.type === "JSXIdentifier" ? (name.name as string) : null;
      if (!attribute || !TEXT_ATTRIBUTES.has(attribute)) {
        return;
      }
      const value = child(node, "value");
      const texts =
        value?.type === "JSXExpressionContainer"
          ? literals(child(value, "expression"))
          : literals(value);
      for (const text of texts) {
        if (tooLong(text)) {
          fail(node.start, `${attribute}=${quote(text)}`);
        }
      }
    }
  });
  return failures;
}

/**
 * Every `.tsx` file outside `ui/strings/`. Test files, `tests/` and
 * `spikes/` are left out: nothing in them reaches a user.
 */
export function isProductTsx(path: string): boolean {
  return (
    path.endsWith(".tsx") &&
    !path.startsWith("ui/strings/") &&
    // shadcn's generated components stay unedited (12 §2.1).
    !path.startsWith("ui/components/ui/") &&
    !path.startsWith("tests/") &&
    !path.startsWith("spikes/") &&
    !isTestFile(path)
  );
}

export function checkJsxLiterals(root: string): CheckResult {
  const files = listFiles(root, isProductTsx);
  return {
    name: "JSX literals",
    failures: files.flatMap((file) =>
      jsxLiteralsIn(file, readFileSync(join(root, file), "utf8")),
    ),
    notes: [`${files.length} .tsx files checked`],
  };
}

if (import.meta.main) {
  const result = checkJsxLiterals(process.cwd());
  for (const failure of result.failures) {
    console.error(failure);
  }
  process.exitCode = result.failures.length > 0 ? 1 : 0;
}
