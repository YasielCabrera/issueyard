import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import {
  type AstNode,
  child,
  identifierName,
  parse,
  stringValue,
  walk,
} from "./ast.ts";
import type { CheckResult } from "./check.ts";
import { isCodeFile, isTestFile, listFiles, topLevelDirs } from "./files.ts";

/** The folders of the layout in 17 and the tsconfig `paths` aliases, which a bare specifier may name. */
const LAYOUT_FOLDERS = [
  "document-models",
  "scalars",
  "processors",
  "subgraphs",
  "editors",
  "ui",
  "hosts",
  "packages",
  "tests",
  "scripts",
  "spikes",
  "deploy",
  "pieces",
  "agents",
  "reactor",
];

export type Import = { specifier: string; line: number; typeOnly: boolean };

export function importsIn(
  file: string,
  source: string,
): { imports: Import[]; readsProcess: number[] } {
  const parsed = parse(file, source);
  const imports: Import[] = [];
  const readsProcess: number[] = [];
  walk(parsed.program, (node, parent) => {
    let specifier: string | null = null;
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportNamedDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      node.type === "ImportExpression"
    ) {
      specifier = stringValue(child(node, "source"));
    } else if (
      node.type === "CallExpression" &&
      identifierName(child(node, "callee")) === "require"
    ) {
      specifier = stringValue((node.arguments as AstNode[])[0] ?? null);
    } else if (
      node.type === "Identifier" &&
      node.name === "process" &&
      !(
        parent?.type === "MemberExpression" &&
        parent.property === node &&
        !parent.computed
      ) &&
      !(parent?.type === "Property" && parent.key === node && !parent.computed)
    ) {
      readsProcess.push(parsed.lineAt(node.start));
    }
    if (specifier !== null) {
      const typeOnly = node.importKind === "type" || node.exportKind === "type";
      imports.push({ specifier, line: parsed.lineAt(node.start), typeOnly });
    }
  });
  return { imports, readsProcess };
}

/**
 * The repository path an import points at, or null for a package outside the
 * repository. Bare specifiers that start with a top-level folder are the
 * tsconfig `paths` aliases (`document-models/*`, `processors/*`, …).
 */
export function resolveImport(
  from: string,
  specifier: string,
  topDirs: Set<string>,
): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const target = posix.normalize(posix.join(posix.dirname(from), specifier));
    return target.startsWith("..") ? null : target;
  }
  const [first, ...rest] = specifier.split("/");
  if (first === "ticket-landia") {
    return rest.length > 0 ? rest.join("/") : "index.ts";
  }
  if (first === "@ticket-landia" && rest.length > 0) {
    return `packages/${rest.join("/")}`;
  }
  if (topDirs.has(first)) {
    return specifier;
  }
  return null;
}

/** `processors/<name>` itself or its index module: the functions other code may call. */
function isEntryModule(segments: string[]): boolean {
  return (
    segments.length === 2 ||
    (segments.length === 3 && /^index\.[cm]?[jt]sx?$/.test(segments[2]))
  );
}

/**
 * The "May import from" column of the layout table in 17, as a check of one
 * import. Returns why it is refused, or null.
 */
export function refusal(
  from: string,
  target: string,
  typeOnly: boolean,
): string | null {
  const source = from.split("/");
  const segments = target.split("/");
  const [top] = segments;
  const own = (depth: number) =>
    source.length > depth &&
    segments.slice(0, depth).join("/") === source.slice(0, depth).join("/");
  const inFolder = source.length > 2;

  // A test beside its code may use the shared harnesses of tests/.
  if (isTestFile(from) && top === "tests") {
    return null;
  }

  // The harnesses and the sync suite run on the throwaway model of spikes/q18 (16 "Spikes").
  if (top === "spikes" && source[0] !== "spikes" && source[0] !== "tests") {
    return "nothing but a test imports a spike";
  }

  switch (source[0]) {
    case "document-models": {
      return ["document-models", "scalars", "packages"].includes(top)
        ? null
        : "document-models/ may import only scalars/ and packages/: reducers are pure";
    }
    case "scalars": {
      return top === "scalars" ? null : "scalars/ imports nothing of ours";
    }
    case "processors": {
      if (["document-models", "scalars", "packages"].includes(top)) {
        return null;
      }
      if (
        top === "processors" &&
        (!inFolder || own(2) || isEntryModule(segments))
      ) {
        return null;
      }
      return top === "processors"
        ? "a processor reaches another processor only through the functions its index module exports"
        : "processors/ may import document-models/, scalars/, packages/ and other processors' index modules";
    }
    case "subgraphs": {
      if (["document-models", "packages"].includes(top)) {
        return null;
      }
      if (top === "subgraphs" && (!inFolder || own(2))) {
        return null;
      }
      if (top === "processors" && isEntryModule(segments)) {
        return null;
      }
      return "subgraphs/ may import document-models/, packages/ and the index modules of processors";
    }
    case "editors": {
      if (top === "ui") {
        return null;
      }
      if (top === "editors" && (!inFolder || own(2))) {
        return null;
      }
      if (top === "document-models" && source[1] !== "workspace-app") {
        return null;
      }
      return source[1] === "workspace-app"
        ? "editors/workspace-app/ may import only ui/"
        : "editors/ may import ui/ and document-models/";
    }
    case "ui": {
      // The shell's version line reads the root package's version.
      if (target === "package.json") {
        return null;
      }
      return ["ui", "document-models", "packages"].includes(top)
        ? null
        : "ui/ may import document-models/ and packages/";
    }
    case "hosts": {
      if (source.length !== 3 || source[2] !== "host.js") {
        return null;
      }
      if (top === "hosts" || target === "powerhouse.config.json") {
        return null;
      }
      return typeOnly
        ? null
        : "a host file imports only powerhouse.config.json and sibling host files";
    }
    case "packages": {
      return top === "packages"
        ? null
        : "packages/ never import the root package";
    }
    default: {
      return null;
    }
  }
}

export function checkImportBoundaries(root: string): CheckResult {
  const result: CheckResult = {
    name: "Import boundaries",
    failures: [],
    notes: [],
  };
  const topDirs = new Set([...LAYOUT_FOLDERS, ...topLevelDirs(root)]);
  const files = listFiles(root, isCodeFile);
  for (const file of files) {
    const { imports, readsProcess } = importsIn(
      file,
      readFileSync(join(root, file), "utf8"),
    );
    const isHostFile = /^hosts\/[^/]+\/host\.js$/.test(file);
    for (const item of imports) {
      const target = resolveImport(file, item.specifier, topDirs);
      const external = target === null;
      const why = external
        ? isHostFile && !item.typeOnly
          ? "a host file imports only powerhouse.config.json and sibling host files"
          : null
        : refusal(file, target, item.typeOnly);
      if (why) {
        result.failures.push(
          `${file}:${item.line}: imports "${item.specifier}"; ${why}`,
        );
      }
    }
    if (isHostFile) {
      for (const line of readsProcess) {
        result.failures.push(
          `${file}:${line}: reads process; a host file never reads process`,
        );
      }
    }
  }
  result.notes.push(`${files.length} code files checked`);
  return result;
}
