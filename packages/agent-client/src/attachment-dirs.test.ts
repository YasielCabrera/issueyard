import { execFileSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  renameSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import type * as Fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  attachmentFile,
  readAttachment,
  type ReadDirs,
} from "./attachment-dirs.js";

const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as (() => void) | undefined,
}));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>) => {
      hooks.beforeOpen?.();
      return fs.openSync(...args);
    },
  };
});
afterEach(() => (hooks.beforeOpen = undefined));

// Not realpath'd, so on macOS the directories go through /var → /private/var.
const base = mkdtempSync(join(tmpdir(), "iy-dirs-"));
const dir = (name: string) => {
  const path = join(base, name);
  mkdirSync(path, { recursive: true });
  return path;
};
const file = (path: string) => {
  writeFileSync(path, "x");
  return path;
};
const project = dir("project");
const temp = dir("temp");
const extra = dir("extra");
const root = dir("root");
const elsewhere = dir("elsewhere");
const config = dir("root/config");
const dirs: ReadDirs = {
  cwd: project,
  temp,
  attachmentDirs: [extra],
  roots: [root],
  refused: [config],
};

const containing = (text: string): unknown => expect.stringContaining(text);

afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("the directories the bridge reads attachments from", () => {
  it("reads a file under the working directory, the temp directory, an attachment directory or a root", () => {
    for (const path of [
      file(join(project, "a.png")),
      "a.png",
      file(join(temp, "b.png")),
      file(join(extra, "c.png")),
      file(join(root, "d.png")),
    ])
      expect(attachmentFile(path, dirs), path).toHaveProperty("file");
  });

  // AC 10-22
  it("names the working and temp directories when it refuses a path", () => {
    const outside = file(join(elsewhere, "e.png"));
    expect(attachmentFile(outside, dirs)).toEqual({
      error: containing(
        `the working directory ${project}, the temp directory ${temp}`,
      ),
    });
  });

  // AC 10-22
  it("refuses the bridge's configuration even under a root", () => {
    const key = file(join(config, "servers.json"));
    expect(attachmentFile(key, dirs)).toEqual({
      error: containing("the bridge's own configuration"),
    });
    expect(
      attachmentFile(key, { ...dirs, refused: [realpathSync(config)] }),
    ).toHaveProperty("error");
  });

  it("refuses the bridge's configuration under another spelling of its case", () => {
    const key = file(join(config, "case.json"));
    const shouted = key.replace(join("root", "config"), join("ROOT", "Config"));
    if (!existsSync(shouted)) return; // A case-sensitive file system.
    expect(readAttachment(shouted, dirs)).toEqual({
      error: containing("the bridge's own configuration"),
    });
  });

  it("names the configuration directory by its absolute path", () => {
    const key = file(join(config, "relative.json"));
    expect(
      readAttachment(key, { ...dirs, refused: ["../root/config"] }),
    ).toEqual({ error: containing(`(${config})`) });
  });

  it("refuses a hard link to the bridge's own file, and reads other hard links", () => {
    linkSync(file(join(config, "linked.json")), join(project, "linked.json"));
    expect(readAttachment(join(project, "linked.json"), dirs)).toEqual({
      error: containing("the bridge's own configuration"),
    });
    linkSync(file(join(elsewhere, "g.png")), join(project, "g.png"));
    expect(readAttachment(join(project, "g.png"), dirs)).toHaveProperty(
      "bytes",
    );
  });

  it("refuses a file whose directory became a symlink after the check", () => {
    file(join(dir("project/swap"), "f.txt"));
    file(join(dir("elsewhere/swap"), "f.txt"));
    hooks.beforeOpen = () => {
      hooks.beforeOpen = undefined;
      renameSync(join(project, "swap"), join(project, "swapped"));
      symlinkSync(join(elsewhere, "swap"), join(project, "swap"));
    };
    expect(readAttachment(join(project, "swap", "f.txt"), dirs)).toEqual({
      error: containing("changed while the bridge checked it"),
    });
  });

  it("refuses a file over 50 MiB before reading it", () => {
    const big = file(join(project, "big.bin"));
    truncateSync(big, 50 * 1024 * 1024 + 1);
    expect(readAttachment(big, dirs)).toEqual({
      error: containing("over 50 MiB"),
    });
  });

  it("reads only a regular file", () => {
    const nonFiles = [dir("project/folder")];
    if (process.platform !== "win32") {
      execFileSync("mkfifo", [join(project, "fifo")]);
      nonFiles.push(join(project, "fifo"));
    }
    for (const path of nonFiles)
      expect(readAttachment(path, dirs), path).toEqual({
        error: containing("isn't a regular file"),
      });
  });

  it("follows symlinks and .. before it decides", () => {
    file(join(elsewhere, "secret"));
    symlinkSync(join(elsewhere, "secret"), join(project, "link"));
    symlinkSync(config, join(extra, "config-link"));
    file(join(config, "key.json"));
    for (const path of [
      join(project, "link"),
      join(project, "..", "elsewhere", "secret"),
      join(extra, "config-link", "key.json"),
    ])
      expect(attachmentFile(path, dirs), path).toHaveProperty("error");
  });

  it("reads the real file it checked", () => {
    const target = file(join(root, "f.png"));
    symlinkSync(target, join(temp, "f-link.png"));
    expect(readAttachment(join(temp, "f-link.png"), dirs)).toEqual({
      file: realpathSync(target),
      bytes: Buffer.from("x"),
    });
  });
});
