// Build a separate generic Connect with an empty local package. The only way
// Issueyard can reach this host is through Package Manager and the test CDN.
import {
  cpSync,
  readdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
export function buildHost(target: string) {
  const dest = resolve(target);
  if (existsSync(dest) && !existsSync(join(dest, ".test-connect")))
    throw new Error("Choose an unused fixture directory");
  mkdirSync(join(dest, "hosts/connect"), { recursive: true });
  const write = (name: string, content: string) =>
    writeFileSync(join(dest, name), content);
  const read = <T>(name: string) =>
    JSON.parse(readFileSync(join(root, name), "utf8")) as T;
  write(".test-connect", "fixture");
  for (const name of ["pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc"])
    cpSync(join(root, name), join(dest, name));
  cpSync(
    join(root, "deploy/backup/package.json"),
    join(dest, "deploy/backup/package.json"),
  );
  for (const name of readdirSync(join(root, "packages"))) {
    const file = join("packages", name, "package.json");
    if (existsSync(join(root, file)))
      cpSync(join(root, file), join(dest, file));
  }
  // Someone else's Connect runs the published packages, without our patch.
  const settings = readFileSync(join(dest, "pnpm-workspace.yaml"), "utf8");
  write(
    "pnpm-workspace.yaml",
    settings.replace(/^patchedDependencies:\n(?:[ \t]+[^\n]*\n?)*/m, ""),
  );
  const pkg = read<{
    name: string;
    version: string;
    scripts: Record<string, string>;
  }>("package.json");
  pkg.name = "connect-compatibility-fixture";
  pkg.version = "1.0.0";
  pkg.scripts = {};
  write("package.json", JSON.stringify(pkg));
  const config = read<{
    connect: {
      packages: { externalEnabled: boolean };
      branding: { appName: string };
    };
    packageRegistryUrl: string;
  }>("powerhouse.config.json");
  config.connect.packages.externalEnabled = true;
  config.connect.branding = { appName: "Connect" };
  config.packageRegistryUrl = "/registry";
  write("powerhouse.config.json", JSON.stringify(config));
  write(
    "powerhouse.manifest.json",
    JSON.stringify({
      name: pkg.name,
      description: "Generic Connect",
      documentModels: [],
      editors: [],
      apps: [],
      processors: [],
      subgraphs: [],
    }),
  );
  write(
    "index.ts",
    `export const documentModels=[]; export const editors=[]; export const manifest={name:"connect-compatibility-fixture",documentModels:[],apps:[],editors:[]};`,
  );
  for (const name of [
    "document-models",
    "editors",
    "processors",
    "subgraphs",
    "reactor",
  ]) {
    mkdirSync(join(dest, name), { recursive: true });
    write(name + "/index.ts", "export {};");
  }
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        target: "esnext",
        jsx: "react-jsx",
        strict: true,
        skipLibCheck: true,
        noEmit: true,
      },
      include: ["*.ts", "*.tsx"],
    }),
  );
  write(
    "main.tsx",
    'import {startConnect} from "@powerhousedao/connect"; startConnect(()=>import("./index.js"));',
  );
  write(
    "index.html",
    `<!doctype html><html><head><meta charset="utf-8"><title>Connect</title></head><body><div id="root"></div><link href="/style.css" rel="stylesheet"><script type="module" src="/main.tsx"></script></body></html>`,
  );
  write(
    "style.css",
    '@import "tailwindcss"; @import "@powerhousedao/connect/tailwind.css";',
  );
  write(
    "hosts/connect/host.js",
    `import config from "../../powerhouse.config.json" with {type:"json"};
export default {name:"independent-connect",runner:{module:"@powerhousedao/ph-cli/runners/connect",port:18990},
 config:config.connect,profile:{appId:"org.example.connect.test",name:"test-connect"},
 reactor:{protocol:config.connect.reactor,backends:{main:{kind:"worker"}},drives:[]}};`,
  );
  for (const args of [
    ["install", "--no-frozen-lockfile", "--offline"],
    ["exec", "ph-cli", "run", "connect", "build"],
  ]) {
    execFileSync("pnpm", args, {
      cwd: dest,
      timeout: 240_000,
      stdio: "inherit",
      env: { ...process.env, NODE_ENV: "production" },
    });
  }
}
if (import.meta.main && process.argv[2]) buildHost(process.argv[2]);
