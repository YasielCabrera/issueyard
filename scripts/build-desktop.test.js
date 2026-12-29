import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { packDesktopRuntime, verifyDesktopRuntime } from "./build-desktop.mjs";

it("checks the actual desktop server modules even when versions match", () => {
  const stack = mkdtempSync(join(tmpdir(), "issueyard-runtime-"));
  try {
    packDesktopRuntime(stack);
    expect(readdirSync(stack).sort()).toEqual(["reactor-api.tgz"]);
    const packages = {};
    for (const file of readdirSync(stack)) {
      const name = file.slice(0, -4);
      const path = "node_modules/@powerhousedao/" + name;
      const target = join(stack, path);
      mkdirSync(target, { recursive: true });
      execFileSync("tar", ["-xzf", join(stack, file), "--strip-components=1"], {
        cwd: target,
      });
      expect(readdirSync(target).sort()).toEqual([
        "LICENSE",
        "dist",
        "package.json",
      ]);
      const { version } = JSON.parse(
        readFileSync(join(target, "package.json"), "utf8"),
      );
      packages[path] = { version, resolved: "file:" + file };
    }
    const check = () => {
      writeFileSync(
        join(stack, "package-lock.json"),
        JSON.stringify({ packages }),
      );
      verifyDesktopRuntime(stack);
    };
    check();
    const runtime = "node_modules/@powerhousedao/reactor-api";
    const other = "node_modules/other/" + runtime;
    packages[other] = {
      ...packages[runtime],
      resolved: "https://registry.example/reactor-api.tgz",
    };
    expect(check).toThrow("Expected the local build of " + other);
    delete packages[other];
    writeFileSync(
      join(stack, runtime, "dist/index.mjs"),
      "/* mismatched bytes */",
    );
    expect(check).toThrow("Mismatched desktop runtime file");
    delete packages[runtime];
    expect(check).toThrow("Missing @powerhousedao/reactor-api");
  } finally {
    rmSync(stack, { recursive: true, force: true });
  }
});
