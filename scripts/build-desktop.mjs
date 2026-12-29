// The desktop runner installs ph-run in a new tree with npm. Give it the
// project's patched packages as local overrides, including transitive uses.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");
// Connect and its worker are already compiled into the staged web assets.
const packages = ["reactor-api"];
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

function installed(name) {
  const dir = join(root, "node_modules/@powerhousedao", name);
  const pkg = read(join(dir, "package.json"));
  const patch = join(root, "patches", "@powerhousedao__" + name + ".patch");
  const files = Array.from(
    readFileSync(patch, "utf8").matchAll(/^\+\+\+ b\/(dist\/[\w.-]+\.m?js)$/gm),
    ([, file]) => file,
  );
  if (
    pkg.name !== "@powerhousedao/" + name ||
    pkg.files?.length !== 1 ||
    pkg.files[0] !== "dist" ||
    !files.length
  )
    throw new Error("Check the packaged files for " + name);
  return { dir, pkg, files };
}

/** Only copy the published runtime. pnpm's links must stay in the checkout. */
export function packDesktopRuntime(destination) {
  const work = mkdtempSync(join(destination, "pack-"));
  try {
    for (const name of packages) {
      const { dir } = installed(name);
      const output = join(work, name, "package");
      mkdirSync(output, { recursive: true });
      for (const path of ["package.json", "LICENSE", "dist"])
        cpSync(join(dir, path), join(output, path), { recursive: true });
      execFileSync(
        "tar",
        // GNU tar on Windows reads "C:" in an absolute path as a remote host.
        ["-czf", `../../${name}.tgz`, "package"],
        {
          cwd: join(work, name),
        },
      );
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Check every nested copy, including modules installed for a plugin. */
export function verifyDesktopRuntime(stack) {
  const lock = read(join(stack, "package-lock.json")).packages;
  for (const name of packages) {
    const { dir, pkg, files } = installed(name);
    const suffix = "node_modules/" + pkg.name;
    const paths = Object.keys(lock).filter(
      (path) => path === suffix || path.endsWith("/" + suffix),
    );
    if (!paths.includes(suffix)) throw new Error("Missing " + pkg.name);
    for (const path of paths) {
      if (
        lock[path].version !== pkg.version ||
        !lock[path].resolved?.startsWith("file:")
      )
        throw new Error("Expected the local build of " + path);
      for (const file of files) {
        const shipped = readFileSync(join(stack, path, file));
        if (!shipped.equals(readFileSync(join(dir, file))))
          throw new Error(
            "Mismatched desktop runtime file " + path + "/" + file,
          );
      }
    }
  }
}

if (import.meta.main) {
  const local = mkdtempSync(join(tmpdir(), "issueyard-desktop-runtime-"));
  try {
    const extra = process.env.PH_DESKTOP_LOCAL_PACKAGES;
    if (extra) {
      const source = resolve(root, extra);
      for (const file of readdirSync(source))
        if (file.endsWith(".tgz"))
          copyFileSync(join(source, file), join(local, "extra-" + file));
    }
    packDesktopRuntime(local);
    const manifest = import.meta.resolve("@powerhousedao/ph-cli/package.json");
    const cli = fileURLToPath(new URL("./dist/cli.mjs", manifest));
    execFileSync(process.execPath, [cli, "run", "desktop", "build"], {
      cwd: root,
      env: { ...process.env, PH_DESKTOP_LOCAL_PACKAGES: local },
      stdio: "inherit",
    });
    verifyDesktopRuntime(join(root, "hosts/desktop/tauri-shell/dist-stack"));
  } finally {
    rmSync(local, { recursive: true, force: true });
  }
}
