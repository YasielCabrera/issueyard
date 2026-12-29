import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { createMemoryHistory } from "@tanstack/react-router";
import { driveHistory, driveNavigation } from "./navigation.js";
import { driveSettings } from "../lib/drive-context.js";
import {
  driveIcon,
  ISSUEYARD_ICON,
} from "../../document-models/shared/drive-icon.js";

const entry = new URL(
  "https://connect.example/d/south?tab=documents&iyIssue=old",
);
const { rewrite, href } = driveNavigation("south", entry);
const inbound = (url: URL) => rewrite.input({ url });

it("lets Connect switch drives and pages while the old drive is still mounted", () => {
  const host = createMemoryHistory({ initialEntries: ["/d/south"] });
  const south = driveHistory(host);
  const visited: string[] = [];
  const stop = south.subscribe(({ location }) => visited.push(location.href));
  south.push("/d/south?iyPath=%2Fall");
  expect(south.location.href).toBe("/d/south?iyPath=%2Fall");
  host.push("/d/north");
  south.replace("/d/south?iyPath=%2Fmy");
  expect(host.location.pathname).toBe("/d/north");
  host.push("/settings/packages");
  south.push("/d/south?iyIssue=late");
  expect(host.location.pathname).toBe("/settings/packages");
  expect(visited).toEqual(["/d/south?iyPath=%2Fall"]);
  host.back();
  host.back();
  expect(visited).toEqual(["/d/south?iyPath=%2Fall", "/d/south?iyPath=%2Fall"]);
  stop();
});

it("retains old issue links and round-trips the full desktop workspace within Connect", () => {
  expect(inbound(entry).href).toBe("https://connect.example/~south?issue=old");
  for (const path of [
    "/my",
    "/inbox",
    "/all?issue=id",
    "/APP/dashboards/overview",
    "/initiatives/item",
    "/issue/APP-1/plans/1?edit=1#comment",
    "/APP/settings/automation",
    "/settings/general",
  ]) {
    const source = new URL("/~south" + path, entry);
    const link = new URL(
      href(source.pathname + source.search + source.hash),
      entry,
    );
    expect(link.pathname).toBe("/d/south");
    expect(link.searchParams.get("tab")).toBe("documents");
    expect(inbound(link).href).toBe(source.href);
  }
  expect(href("/~south")).toBe("/d/south?tab=documents");
});

it("never takes a different workspace from copied or stale view parameters", () => {
  for (const target of [
    "../north",
    "//other.test/inbox",
    "/%2e%2e/~north/all",
    "/../../settings",
    "https://other.test",
  ]) {
    const url = new URL(entry);
    url.searchParams.set("iyPath", target);
    expect(inbound(url).pathname).toBe("/~south");
  }
  expect(href("/~north/issue/APP-1")).toBe("/d/south?tab=documents");
});

it("shares every desktop workspace route except separate account and device management", () => {
  const files = readdirSync(
    new URL("../routes/_app/$workspace/", import.meta.url),
    { recursive: true, encoding: "utf8" },
  );
  const hostOnly = new Set([
    "settings/backup",
    "settings/home",
    "settings/devices",
    "settings/desktop-notifications",
    "settings/my-agents",
  ]);
  const routes = files
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => f.replaceAll("\\", "/").replace(/(?:index)?\.tsx$/, ""))
    .filter((f) => !hostOnly.has(f));
  const source = readFileSync(new URL("./pages.mjs", import.meta.url), "utf8");
  const embedded = Array.from(
    source.matchAll(/^\s*(?:"([^"]+)"|([\w$]+)): /gm),
    (m) => m[1] || m[2],
  );
  expect(embedded.sort()).toEqual(routes.sort());
  expect([...driveSettings].sort()).toEqual(
    routes
      .filter((key) => key.startsWith("settings/"))
      .map((key) => key.slice(9))
      .sort(),
  );
});

it("uses the real offline brand asset when a custom organization logo is absent or removed", () => {
  const asset = readFileSync(
    new URL("../assets/brand/mark-96.webp", import.meta.url),
  );
  expect(ISSUEYARD_ICON).toBe(
    "data:image/webp;base64," + asset.toString("base64"),
  );
  for (const value of [
    null,
    undefined,
    "",
    "🌇",
    "https://example.com/icon",
    "data:image/svg+xml;base64,AAA=",
  ])
    expect(driveIcon(value)).toBe(ISSUEYARD_ICON);
  const custom = "data:image/png;base64,AAAA";
  expect(driveIcon(custom)).toBe(custom);
});
