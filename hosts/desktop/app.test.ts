import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppJson, projectShell } from "@powerhousedao/desktop";
import { describe, expect, it } from "vitest";

const here = new URL(".", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, here), "utf8");

describe("desktop app identity", () => {
  it("app.json and host.js name the same identifier", () => {
    const { identifier } = JSON.parse(read("./app.json")) as {
      identifier: string;
    };
    const appId = /appId:\s*"([^"]+)"/.exec(read("./host.js"))?.[1];
    expect(identifier).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i);
    expect(appId).toBe(identifier);
  });

  // The shell drops a layer whose file is missing without a word.
  it("the loading page's wallpaper files exist", () => {
    const { background } = JSON.parse(read("./app.json")) as {
      background: { layers: { src: { light: string; dark: string } }[] };
    };
    const files = background.layers.flatMap((layer) => [
      layer.src.light,
      layer.src.dark,
    ]);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files)
      expect(existsSync(new URL(file, import.meta.url)), file).toBe(true);
  });
});

describe("the desktop window's Connect", () => {
  // A service worker would serve its cached build after an update and offer
  // "A new version of Connect is available" (15 "Upgrades and version skew").
  it("runs no offline service worker, while a browser's Connect keeps it", async () => {
    type Host = {
      default: {
        config: { app?: { offline?: boolean } };
        children?: Record<string, { config: { app?: { offline?: boolean } } }>;
      };
    };
    const desktop = (await import(
      new URL("./host.js", import.meta.url).href
    )) as Host;
    const connect = (await import(
      new URL("../connect/host.js", import.meta.url).href
    )) as Host;
    expect(
      desktop.default.children?.["desktop-connect"]?.config.app?.offline,
    ).toBe(false);
    expect(connect.default.config.app?.offline).toBe(true);
  });
});

describe("the shell's commands", () => {
  // Tauri refuses a command that Connect, a page served from 127.0.0.1, calls
  // unless a capability grants it. The runner grants only the commands its
  // generated build.rs declares; tauri-shell/ grants the ones our shell adds.
  it("are each granted to Connect's origin, by the runner or by tauri-shell/", () => {
    const hostDir = mkdtempSync(join(tmpdir(), "issueyard-shell-"));
    const { background: _, ...app } = loadAppJson(fileURLToPath(here));
    const config = JSON.parse(read("../../powerhouse.config.json")) as {
      studio: { port: number };
    };
    const { shellDir } = projectShell({
      hostDir,
      app: { ...app, icon: fileURLToPath(new URL("./icon.png", here)) },
      connectPort: config.studio.port,
    });
    const generated = (file: string) =>
      readFileSync(join(shellDir, file), "utf8");
    const quoted = (text: string) =>
      [...text.matchAll(/"(\w+)"/g)].map((match) => match[1]);

    const handled = [
      ...(/generate_handler!\[([^\]]*)\]/
        .exec(read("./shell/src/lib.rs"))?.[1]
        .matchAll(/::(\w+)/g) ?? []),
    ].map((match) => match[1]);
    const runner = quoted(
      /commands\(&\[([^\]]*)\]/.exec(generated("build.rs"))?.[1] ?? "",
    );
    const permission = read("./tauri-shell/permissions/issueyard.toml");
    const ours = quoted(
      /commands\.allow = \[([^\]]*)\]/.exec(permission)?.[1] ?? "",
    );
    expect(handled.length).toBeGreaterThan(runner.length);
    expect(ours.filter((command) => runner.includes(command))).toEqual([]);
    expect([...runner, ...ours].sort()).toEqual([...handled].sort());

    type Capability = {
      windows: string[];
      remote: { urls: string[] };
      permissions: unknown[];
    };
    const connect = JSON.parse(
      generated("capabilities/connect.json"),
    ) as Capability;
    const issueyard = JSON.parse(
      read("./tauri-shell/capabilities/issueyard.json"),
    ) as Capability;
    expect(permission).toContain('identifier = "issueyard-shell"');
    expect(issueyard.permissions).toEqual(["issueyard-shell"]);
    expect(issueyard.remote).toEqual(connect.remote);
    expect(issueyard.windows).toEqual(connect.windows);
  });
});
