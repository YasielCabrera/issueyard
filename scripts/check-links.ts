import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseHeading, proseLines } from "./criteria/markdown.ts";

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const INLINE_LINK =
  /!?\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g;
const REFERENCE = /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+.*)?$/;

/** GitHub's heading anchor: lowercase, punctuation dropped, each space a hyphen. */
export function slug(heading: string): string {
  return heading
    .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replaceAll(/\s/g, "-");
}

export function anchors(markdown: string): Set<string> {
  const found = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of proseLines(markdown)) {
    const heading = parseHeading(line.text);
    if (heading) {
      const base = slug(heading.title);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      found.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const match of line.text.matchAll(/\bid="([^"]+)"/g)) {
      found.add(match[1]);
    }
  }
  return found;
}

export function linksIn(markdown: string): { line: number; target: string }[] {
  const links: { line: number; target: string }[] = [];
  for (const line of proseLines(markdown)) {
    const text = line.text.replaceAll(/(`+).*?\1/g, "");
    const reference = REFERENCE.exec(text);
    if (reference) {
      links.push({ line: line.number, target: reference[1] });
    }
    for (const match of text.matchAll(INLINE_LINK)) {
      links.push({ line: line.number, target: match[1] });
    }
  }
  return links;
}

function markdownFiles(path: string): string[] {
  if (!statSync(path).isDirectory()) {
    return [path];
  }
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? markdownFiles(join(path, entry.name))
      : entry.name.endsWith(".md")
        ? [join(path, entry.name)]
        : [],
  );
}

/** Every relative link and anchor in the Markdown files under the given paths. */
export function checkLinks(root: string, paths: string[]): string[] {
  const failures: string[] = [];
  const cache = new Map<string, Set<string>>();
  const anchorsOf = (file: string) => {
    if (!cache.has(file)) {
      cache.set(file, anchors(readFileSync(file, "utf8")));
    }
    return cache.get(file) ?? new Set<string>();
  };
  const files = paths
    .flatMap((path) => markdownFiles(resolve(root, path)))
    .sort();
  for (const file of files) {
    const name = relative(root, file);
    for (const { line, target } of linksIn(readFileSync(file, "utf8"))) {
      if (!target || EXTERNAL.test(target)) {
        continue;
      }
      const hash = target.indexOf("#");
      const path = hash === -1 ? target : target.slice(0, hash);
      const anchor =
        hash === -1 ? null : decodeURIComponent(target.slice(hash + 1));
      const destination = path
        ? resolve(dirname(file), decodeURIComponent(path))
        : file;
      if (!existsSync(destination)) {
        failures.push(
          `${name}:${line}: ${target}: ${relative(root, destination)} doesn't exist`,
        );
      } else if (
        anchor !== null &&
        destination.endsWith(".md") &&
        !anchorsOf(destination).has(anchor)
      ) {
        failures.push(
          `${name}:${line}: ${target}: no heading in ${relative(root, destination)} has the anchor #${anchor}`,
        );
      }
    }
  }
  return failures;
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  const failures = checkLinks(
    process.cwd(),
    paths.length > 0 ? paths : ["docs/specs"],
  );
  for (const failure of failures) {
    console.error(failure);
  }
  console.log(
    failures.length === 0
      ? "Links and anchors: ok"
      : `Links and anchors: ${failures.length} broken`,
  );
  process.exitCode = failures.length > 0 ? 1 : 0;
}
