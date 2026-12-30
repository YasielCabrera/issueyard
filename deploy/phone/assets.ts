// The phone app is the hosted web client in a native shell: this copies the
// site `ph run connect build` made and sets the two things a phone needs.
import {
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { mergeConfig } from "../connect/config.ts";

const root = path.resolve(import.meta.dirname, "../..");
const site = path.join(root, ".ph/connect-build/dist");
const out = path.join(import.meta.dirname, "dist");

/** The web client's config, for a phone. */
export const phoneConfig = (built: string) =>
  mergeConfig(JSON.parse(built), {
    connect: {
      // The reactor runs in the page. Android gives a page the app serves
      // itself no shared worker (tauri-apps/wry#1709).
      instance: { reactorClient: "in-process" },
      // The app carries its files, so no service worker has to keep them.
      app: { offline: false },
    },
  });

export function phoneAssets(): string {
  if (!existsSync(path.join(site, "index.html")))
    throw new Error(
      "Build the web client first: pnpm exec ph-cli run connect build",
    );
  rmSync(out, { recursive: true, force: true });
  cpSync(site, out, { recursive: true });
  const config = path.join(out, "powerhouse.config.json");
  writeFileSync(
    config,
    JSON.stringify(phoneConfig(readFileSync(config, "utf8"))),
  );
  // No home until the person picks one. Tauri answers a path without a file
  // with index.html, so the absence needs a file.
  writeFileSync(path.join(out, "home.json"), "null");
  return out;
}

if (import.meta.main) console.log(`Phone assets: ${phoneAssets()}`);
