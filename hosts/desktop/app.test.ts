import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), "utf8");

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
