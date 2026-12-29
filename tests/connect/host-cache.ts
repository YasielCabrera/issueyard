// Only focused checks reuse the independent shell. Publication qualification
// always builds both hosts and checks their installed peer dependencies.
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { buildHost } from "./build-host.ts";

const shell = ".ph/connect-build/dist";

function inputs(root: string) {
  const hash = createHash("sha256").update(
    [process.platform, process.arch, process.version].join("/"),
  );
  // These are the inputs buildHost copies into its independent project.
  for (const name of [
    "tests/connect/build-host.ts",
    "tests/connect/host-cache.ts",
    ".npmrc",
    "package.json",
    "powerhouse.config.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "deploy/backup/package.json",
    ...readdirSync(join(root, "packages"))
      .sort()
      .map((dir) => join("packages", dir, "package.json"))
      .filter((file) => existsSync(join(root, file))),
  ])
    hash.update(name).update(readFileSync(join(root, name)));
  return hash.digest("hex");
}

export function shellDigest(directory: string) {
  const hash = createHash("sha256");
  const files = readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  });
  const pathOf = (file: (typeof files)[number]) =>
    join(file.parentPath, file.name);
  for (const file of files.sort((a, b) =>
    pathOf(a) < pathOf(b) ? -1 : pathOf(a) > pathOf(b) ? 1 : 0,
  )) {
    if (file.isDirectory()) continue;
    if (!file.isFile()) throw new Error("Unexpected file in Connect shell");
    const path = pathOf(file);
    hash
      .update(path.slice(directory.length))
      .update(createHash("sha256").update(readFileSync(path)).digest());
  }
  return hash.digest("hex");
}

export function focusedHost(root: string, target: string) {
  const parent = join(root, ".ph/ci-stacks/connect-shells");
  const cache = join(parent, inputs(root));
  const digest = join(cache, "digest");
  if (existsSync(digest) && existsSync(join(cache, shell))) {
    if (readFileSync(digest, "utf8") === shellDigest(join(cache, shell))) {
      console.log("Using verified independent Connect build");
      return cache;
    }
    console.warn(
      "Independent Connect build changed. Building a fresh fixture.",
    );
  }
  buildHost(target);
  if (!existsSync(cache)) {
    mkdirSync(parent, { recursive: true });
    const staging = mkdtempSync(join(parent, "building-"));
    try {
      cpSync(join(target, shell), join(staging, shell), { recursive: true });
      writeFileSync(join(staging, "digest"), shellDigest(join(staging, shell)));
      try {
        renameSync(staging, cache);
      } catch (error) {
        if (!existsSync(digest)) throw error;
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  return target;
}
