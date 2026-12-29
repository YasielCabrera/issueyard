import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { shellDigest } from "./host-cache.js";

it("checks cached shell contents and file names independently of the checkout path", () => {
  const scratch = mkdtempSync(join(tmpdir(), "connect-shell-"));
  try {
    const left = join(scratch, "left");
    const right = join(scratch, "right");
    for (const directory of [left, right]) {
      mkdirSync(join(directory, "assets"), { recursive: true });
      writeFileSync(join(directory, "index.html"), "connect");
      writeFileSync(join(directory, "assets", "worker.js"), "version1");
    }
    const digest = shellDigest(left);
    expect(shellDigest(right)).toBe(digest);
    const worker = join(right, "assets", "worker.js");
    writeFileSync(worker, "version2");
    expect(shellDigest(right)).not.toBe(digest);
    writeFileSync(worker, "version1");
    expect(shellDigest(right)).toBe(digest);
    renameSync(worker, join(right, "assets", "unknown.js"));
    expect(shellDigest(right)).not.toBe(digest);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
