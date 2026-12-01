// Run after every `shadcn add`: `node ui/components/shadcn-imports.mjs`.
//
// The CLI writes to the literal folder `@/ui/...`, because the project has no
// `@/` alias (the Powerhouse docs forbid one). This moves the files into
// `ui/` and rewrites their imports the way the docs require: relative paths
// that end in `.js`, `import type` on its own line, and Radix from the
// `@radix-ui/react-*` packages @powerhousedao/design-system also uses, so the
// page loads one copy of each.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const staged = join(root, "@");

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  });
}

const kebab = (name) => name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();

function relativeImport(fromFile, target) {
  const path = relative(dirname(fromFile), join(root, target));
  return `${path.startsWith(".") ? path : `./${path}`}.js`;
}

export function rewrite(source, file) {
  return (
    source
      // `cn` is the utils alias the CLI could not resolve.
      .replace(/from "cn"/g, `from "${relativeImport(file, "ui/lib/utils")}"`)
      .replace(
        /from "@\/(ui\/[^"]+)"/g,
        (_, target) => `from "${relativeImport(file, target)}"`,
      )
      .replace(/from "(\.{1,2}\/[^"]+?)(?<!\.js)"/g, 'from "$1.js"')
      .replace(
        /import \{ (\w+)(?: as (\w+))? \} from "radix-ui"/g,
        (_, primitive, local) =>
          `import * as ${local ?? primitive} from "@radix-ui/react-${kebab(primitive)}"`,
      )
      .replace(
        /import \{ ([^}]*?), type (\w+) \} from "([^"]+)"/g,
        (_, values, type, from) =>
          `import { ${values} } from "${from}"\nimport type { ${type} } from "${from}"`,
      )
  );
}

if (existsSync(staged)) {
  for (const from of filesIn(staged)) {
    const to = join(root, relative(join(staged), from));
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
  }
  rmSync(staged, { recursive: true });
}

for (const dir of ["ui/components/ui", "ui/hooks"]) {
  const abs = join(root, dir);
  if (!existsSync(abs)) continue;
  for (const file of filesIn(abs).filter((f) => /\.tsx?$/.test(f))) {
    const source = readFileSync(file, "utf8");
    const next = rewrite(source, file);
    if (next !== source) writeFileSync(file, next);
  }
}
