// ph build writes the latest member of each family in the two package
// entries. Both browser consumers must see the same historical models as the
// owner's document-models barrel. Keep codegen's source files untouched.
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const models = [
  "AccountV1",
  "AccountV2",
  "AccountV3",
  "DashboardV1",
  "InitiativeV1",
  "PlanV1",
  "ProjectV1",
  "IssueV1",
  "IssueV2",
  "ViewV1",
  "WorkspaceV1",
  "ReactorGroupV1",
];
// ph-cli resolves plugin specifiers from the operator's project. Publish the
// same composition with package-relative names so it also works as a dependency.
// The release contains only executable plugins and the public protocol config.
function prepareOwnerHost(root: string, name: string) {
  const src = join(root, "hosts", "switchboard");
  const out = join(root, "dist", "hosts", "switchboard");
  const config = JSON.parse(
    readFileSync(join(root, "powerhouse.config.json"), "utf8"),
  ) as { reactor: { port: number }; connect: { reactor: unknown } };
  mkdirSync(join(out, "plugins"), { recursive: true });
  for (const file of readdirSync(join(src, "plugins"))) {
    if (file.endsWith(".js") && !file.endsWith(".test.js"))
      copyFileSync(join(src, "plugins", file), join(out, "plugins", file));
  }
  const host = readFileSync(join(src, "host.js"), "utf8").replaceAll(
    "./hosts/switchboard/plugins/",
    name + "/hosts/switchboard/plugins/",
  );
  writeFileSync(join(out, "host.js"), host);
  writeFileSync(
    join(root, "dist", "powerhouse.config.json"),
    JSON.stringify({
      reactor: { port: config.reactor.port },
      connect: { reactor: config.connect.reactor },
    }) + "\n",
  );
}

// A package's stylesheet runs in someone else's Connect. Give the editor
// and its Radix portals the exact same theme as ui/routes, without styling
// the host's root or other installed apps. Keep ph build's utilities intact.
export function prepareDriveTheme(root: string) {
  const css = join(root, "dist", "style.css");
  const marker = "/* Issueyard workspace theme */";
  const built = readFileSync(css, "utf8").split(marker)[0].trimEnd();
  // A generic host may have .hidden but not .md:flex. Keep the complete
  // package utility cascade together, confined to the editor, its portals and setup.
  const roots = ".iy-workspace, .iy-drive-portals, .iy-embed";
  const scoped = built.replace(
    "@layer external-packages{",
    `@scope (${roots}){`,
  );
  if (!scoped.includes("@scope (.iy-workspace,"))
    throw new Error("Unexpected Connect package layer");
  const source = readFileSync(join(root, "ui", "style.css"), "utf8");
  const tokens = readFileSync(join(root, "style.css"), "utf8");
  const scope = `:is(${roots})`;
  const block = (sheet: string, selector: string) => {
    const start = sheet.indexOf("\n" + selector + " {");
    const end = sheet.indexOf("\n}", start);
    if (start < 0 || end < 0)
      throw new Error("Missing theme block " + selector);
    return sheet.slice(sheet.indexOf("{", start) + 1, end);
  };
  const directory = join(root, "node_modules", "inter-ui");
  const font = readFileSync(
    join(directory, "inter-variable.css"),
    "utf8",
  ).replaceAll(
    /url\("variable\/([\w-]+\.woff2)[^"]*"\)/g,
    (_, name: string) => {
      copyFileSync(
        join(directory, "variable", name),
        join(root, "dist", "browser", name),
      );
      return 'url("./browser/' + name + '")';
    },
  );
  const rules = source
    .slice(source.indexOf("@layer base {"))
    .replace(/^html\.dark \{[^}]*\}/m, "")
    .replace(/^html \{/m, ":scope {")
    .replace(/^body:has[^}]*\}/m, "");
  if (!rules.includes(":scope {"))
    throw new Error("Missing workspace theme rules");
  writeFileSync(
    css,
    [
      scoped,
      marker,
      font,
      scope + " {",
      block(source, "@theme static"),
      block(source, ":root"),
      block(tokens, ":root"),
      "font-family: var(--font-sans); color: var(--foreground); }",
      ":root.dark " + scope + " {",
      block(source, ":root.dark"),
      block(tokens, ":root.dark"),
      "color-scheme: dark; }",
      "@scope (" + scope + ") {",
      rules,
      "}",
      ".iy-workspace { position:relative; contain:layout; min-width:0; width:100%; height:100%; overflow:hidden; background:var(--background); }",
      ".iy-workspace [data-slot=sidebar-wrapper], .iy-workspace [data-slot=sidebar-container] {height:100%; min-height:0;}",
      "",
    ].join("\n"),
  );
}

export function prepareConnectPackage(root: string) {
  const browser = join(root, "dist", "browser");
  const barrel = readFileSync(
    join(browser, "document-models", "index.js"),
    "utf8",
  );
  const manifest = JSON.parse(
    readFileSync(join(root, "dist", "powerhouse.manifest.json"), "utf8"),
  ) as { connectRoutes?: boolean; apps: { id: string }[] };
  // Other packages share the Connect that installs this one.
  if (manifest.connectRoutes)
    throw new Error("The package must not add pages to Connect.");
  if (!manifest.apps.some((app) => app.id === "workspace-app"))
    throw new Error("Build the Issueyard editor before packing.");
  for (const model of models)
    if (!barrel.includes(model))
      throw new Error(
        `Missing required version ${model} in the browser barrel.`,
      );
  for (const worker of [false, true]) {
    const dir = worker ? join(browser, "reactor") : browser;
    const target = join(dir, "index.js");
    const generated = join(dir, "package.js");
    const entry = readFileSync(target, "utf8");
    if (!entry.startsWith("// Issueyard model versions")) {
      if (existsSync(generated))
        throw new Error(
          "Unexpected package.js. Rebuild in a clean output directory.",
        );
      renameSync(target, generated);
    }
    writeFileSync(
      target,
      `// Issueyard model versions\nexport * from "./package.js";\nimport { ${models.join(", ")} } from "${worker ? ".." : "."}/document-models/index.js";\nexport const documentModels = [${models.join(", ")}];\n`,
    );
  }
  // Pin every tab and worker import, even routes and editor chunks that
  // have not been visited yet. Source maps aren't needed for execution.
  const { name, version } = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ) as { name: string; version: string };
  prepareOwnerHost(root, name);
  prepareDriveTheme(root);
  const files = readdirSync(browser, { recursive: true, encoding: "utf8" })
    .map((path) => "browser/" + path.replaceAll("\\", "/"))
    .filter((path) => /\.(js|mjs|css|wasm|woff2?|png|svg|json)$/.test(path));
  const assets = Object.fromEntries(
    [...files, "style.css", "powerhouse.manifest.json"].sort().map((path) => [
      path,
      createHash("sha256")
        .update(readFileSync(join(root, "dist", path)))
        .digest("hex"),
    ]),
  );
  for (const entry of ["browser/index.js", "browser/reactor/index.js"]) {
    if (!assets[entry]) throw new Error("Missing offline entry " + entry);
  }
  writeFileSync(
    join(root, "dist", "offline-assets.json"),
    JSON.stringify({ name, version, assets }) + "\n",
  );
}
if (import.meta.main) prepareConnectPackage(process.cwd());
