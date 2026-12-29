// The hosted Connect image's web server: the built site, the merged config and
// home.json, and the headers of 14 §8. Nothing is written to disk, so the
// image runs on a read-only root file system.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ServerResponse } from "node:http";
import {
  homeJson,
  mergedConfig,
  securityHeaders,
  type ConnectConfig,
} from "./config.ts";

const siteDir = path.resolve(process.env.SITE_DIR ?? "/site");
const port = Number(process.env.PORT ?? 8080);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".map": "application/json",
};

let config: ConnectConfig;
try {
  config = mergedConfig(
    await readFile(path.join(siteDir, "powerhouse.config.json"), "utf8"),
    process.env,
  );
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const configBody = JSON.stringify(config);
const home = homeJson(process.env);
const headers = securityHeaders(config, process.env);

function send(
  response: ServerResponse,
  status: number,
  body: string | Buffer,
  type: string,
  extra: Record<string, string> = {},
) {
  response.writeHead(status, { ...headers, "content-type": type, ...extra });
  response.end(body);
}

async function file(pathname: string): Promise<string | null> {
  const resolved = path.resolve(siteDir, `.${pathname}`);
  if (!resolved.startsWith(siteDir + path.sep)) return null;
  const info = await stat(resolved).catch(() => null);
  return info?.isFile() ? resolved : null;
}

createServer((request, response) => {
  void (async () => {
    const pathname = decodeURIComponent(
      new URL(request.url ?? "/", "http://connect").pathname,
    );
    if (request.method !== "GET" && request.method !== "HEAD") {
      return send(response, 405, "", "text/plain", { allow: "GET, HEAD" });
    }
    if (pathname === "/powerhouse.config.json") {
      return send(response, 200, configBody, TYPES[".json"], {
        "cache-control": "no-cache",
      });
    }
    if (pathname === "/home.json") {
      return home === null
        ? send(response, 404, "", "text/plain")
        : send(response, 200, JSON.stringify(home), TYPES[".json"], {
            "cache-control": "no-cache",
          });
    }
    const target = await file(pathname === "/" ? "/index.html" : pathname);
    // Routes are client-side: an unknown path without an extension is the app.
    const served =
      target ??
      (path.extname(pathname) === "" ? await file("/index.html") : null);
    if (served === null) return send(response, 404, "", "text/plain");
    const type = TYPES[path.extname(served)] ?? "application/octet-stream";
    const immutable = /\/assets\//.test(served);
    send(response, 200, await readFile(served), type, {
      "cache-control": immutable
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
  })().catch((error) => {
    console.error(error);
    send(response, 500, "", "text/plain");
  });
}).listen(port, "0.0.0.0", () => console.log(`connect listening on ${port}`));
