import { expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import type { ISyncInspector } from "@powerhousedao/reactor";
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type RequestListener,
} from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
import { readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
const types: Record<string, string> = {
  ".css": "text/css",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".json": "application/json",
  ".html": "text/html",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

export function packFixture(target: string) {
  mkdirSync(target, { recursive: true });
  const tgz =
    process.env.ISSUEYARD_CONNECT_ARCHIVE ??
    execFileSync("npm", ["pack", "--silent", "--pack-destination", target], {
      cwd: root,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!;
  execFileSync("tar", ["-xzf", resolve(target, tgz), "-C", target]);
  return join(target, "package");
}

/** Standalone also needs the workspace package outside the shell directory.
 * Check it before seeding a large dataset or launching a persistent browser. */
export async function checkStandalone(site: string) {
  const dist = resolve(site, "../../../dist");
  const manifest = JSON.parse(
    await readFile(join(dist, "offline-assets.json"), "utf8"),
  ) as {
    name: string;
    assets: Record<string, string>;
  };
  expect(manifest.name).toBe("issueyard");
  expect(manifest.assets).toHaveProperty(["browser/reactor/index.js"]);
  await Promise.all(
    Object.entries(manifest.assets)
      .filter(([file]) => file.startsWith("browser/"))
      .map(async ([file, digest]) => {
        const bytes = await readFile(join(dist, file));
        expect(createHash("sha256").update(bytes).digest("hex"), file).toBe(
          digest,
        );
      }),
  );
}

// The worker and vendor bundles each include a copy of the same engine. Both
// must yield the exact built bytes after an offline restart.
export async function checkOfflineEngines(page: Page, site: string) {
  const paths: string[] = [];
  for (const dir of ["__vendor__/assets", "__reactor_worker__/assets"]) {
    for (const file of await readdir(join(site, dir))) {
      if (!/^(pglite|postgres|pg_dump)-[\w-]{8}\.(wasm|data)$/.test(file))
        continue;
      const path = "/" + dir + "/" + file;
      paths.push(path);
      const bytes = await readFile(join(site, path));
      const expected = createHash("sha256").update(bytes).digest("hex");
      const actual = await page.evaluate(async (path) => {
        const response = await fetch(path, { cache: "no-store" });
        if (!response.ok) return String(response.status);
        const buffer = await crypto.subtle.digest(
          "SHA-256",
          await response.arrayBuffer(),
        );
        return Array.from(new Uint8Array(buffer), (x) =>
          x.toString(16).padStart(2, "0"),
        ).join("");
      }, path);
      expect(actual, path).toBe(expected);
    }
  }
  expect(paths.length).toBeGreaterThan(0);
}

/** Production Connect files and the registry endpoints its real Package Manager uses. */
export async function serveConnect({
  site,
  archive,
  additional = {},
  separateRegistry = false,
  renown,
  home,
  otherOwners = [],
  port = 0,
}: {
  site: string;
  archive?: string;
  additional?: Record<string, string>;
  separateRegistry?: boolean;
  renown: string;
  home: { homeUrl: string; appKey: string };
  otherOwners?: string[];
  port?: number;
}) {
  if (!archive) await checkStandalone(site);
  const config = JSON.parse(
    readFileSync(join(site, "powerhouse.config.json"), "utf8"),
  ) as {
    connect: {
      renown: { url: string };
      app: { offline: boolean; cookieBanner: boolean };
    };
    packageRegistryUrl: string;
  };
  // The fixture starts the Switchboard programmatically instead of ph-cli.
  // Advertise the same Renown endpoint the in-memory runner was given.
  vi.stubEnv("RENOWN_URL", renown);
  config.connect.renown.url = renown;
  config.connect.app.offline = true;
  config.connect.app.cookieBanner = false;

  const pkg = archive
    ? (JSON.parse(readFileSync(join(archive, "package.json"), "utf8")) as {
        version: string;
      })
    : null;
  const manifest = archive
    ? (JSON.parse(
        readFileSync(join(archive, "dist/powerhouse.manifest.json"), "utf8"),
      ) as { documentModels: { id: string }[] })
    : null;
  const item = {
    name: "issueyard",
    version: pkg?.version,
    description: "An issue tracker",
    path: "issueyard",
    manifest,
    versions: [pkg?.version],
    distTags: { latest: pkg?.version },
    documentTypes: manifest?.documentModels.map((m) => m.id),
  };
  const requests: string[] = [];
  const unavailable = new Set<string>();
  const corrupt = new Set<string>();
  const handle: RequestListener = (request, response) => {
    const path = decodeURIComponent(
      new URL(request.url ?? "/", "http://localhost").pathname,
    );
    if (path.startsWith("/registry")) requests.push(path);
    const send = (type: string, body: string | Buffer, code = 200) => {
      response.writeHead(code, {
        "content-type": type,
        "cache-control": "no-cache",
        ...(path.startsWith("/registry/") && {
          "access-control-allow-origin": "*",
        }),
      });
      response.end(body);
    };
    const json = (body: unknown) =>
      send("application/json", JSON.stringify(body));
    void (async () => {
      if (path === "/powerhouse.config.json") return json(config);
      if (path === "/home.json")
        return unavailable.has(path)
          ? send("text/plain", "Home removed", 404)
          : json(home);
      if (archive && path === "/registry/packages")
        return json({
          items: [item],
          total: 1,
          hasMore: false,
          offset: 0,
          limit: 50,
        });
      if (archive && path === "/registry/packages/issueyard") return json(item);
      const cdn = path.match(
        /^\/registry\/-\/cdn\/issueyard(?:@([^/]+))?\/(.+)$/,
      );
      let base = site;
      let file = path.replace(/^\//, "");
      if (cdn && archive) {
        const release =
          cdn[1] && cdn[1] !== pkg?.version && cdn[1] !== "latest"
            ? Object.hasOwn(additional, cdn[1]) && additional[cdn[1]]
            : archive;
        if (!release || unavailable.has(cdn[1] + "/" + cdn[2]))
          return send("text/plain", "missing release file", 404);
        if (corrupt.has(cdn[1] + "/" + cdn[2]))
          return send("text/javascript", "/* truncated release file */");
        base = cdn[2] === "package.json" ? release : join(release, "dist");
        file = cdn[2];
      }
      if (
        path.startsWith("/dist/browser/") ||
        path === "/dist/offline-assets.json"
      )
        base = resolve(site, "../../..");
      const full = resolve(base, file);
      if (full !== resolve(base) && !full.startsWith(resolve(base) + sep))
        return send("text/plain", "", 404);
      const ok = (await stat(full).catch(() => undefined))?.isFile();
      if (!ok && (extname(file) || cdn)) return send("text/plain", "", 404);
      const target = ok ? full : join(site, "index.html");
      if (separateRegistry && target === join(site, "index.html")) {
        // The host builds before the test binds its random registry port.
        // Apply the operator's exact script origin to the generated policy.
        const html = await readFile(target, "utf8");
        return send(
          types[".html"],
          html.replace(" /registry;", " " + registryOrigin + ";"),
        );
      }
      send(
        types[extname(target)] ?? "application/octet-stream",
        await readFile(target),
      );
    })().catch(() => send("text/plain", "", 500));
  };
  const listener = createServer(handle);
  await new Promise<void>((done, reject) => {
    listener.on("error", reject);
    listener.listen(port, "127.0.0.1", done);
  });
  const address = listener.address();
  if (typeof address !== "object" || !address)
    throw new Error("No browser test listener");
  const origin = "http://127.0.0.1:" + address.port;
  let registryOrigin = origin;
  const servers = [listener];
  if (separateRegistry) {
    const registry = createServer((req, res) => {
      if (req.url?.startsWith("/registry/")) return handle(req, res);
      res.writeHead(404).end();
    });
    servers.push(registry);
    await new Promise<void>((done, reject) => {
      registry.on("error", reject);
      registry.listen(0, "127.0.0.1", done);
    });
    const bound = registry.address();
    if (!bound || typeof bound === "string")
      throw new Error("No registry listener");
    registryOrigin = "http://127.0.0.1:" + bound.port;
  }
  if (archive) config.packageRegistryUrl = registryOrigin + "/registry";
  const network = await browserNetwork(
    origin,
    registryOrigin,
    home.homeUrl,
    renown,
    otherOwners,
  );
  return {
    origin,
    registryOrigin,
    network,
    launch: (dir: string, offline = false) =>
      chromium.launchPersistentContext(dir, {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...network.profile(offline),
      }),
    requests,
    unavailable,
    corrupt,
    stop: async () => {
      await network.stop();
      for (const server of servers)
        await new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        });
    },
  };
}

/** What the page shows, to print when a test fails. */
export const pageText = (page: Page) =>
  page
    .locator("body")
    .innerText({ timeout: 3000 })
    .catch(() => "");

export function observe(page: Page) {
  page.setDefaultTimeout(30000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (line) => {
    errors.push(line.text().split("\n")[0]?.slice(0, 640));
  });
  page.on("requestfailed", (request) => {
    const url = URL.parse(request.url());
    if (url?.pathname.includes("/-/cdn/issueyard@"))
      errors.push("Unavailable package file " + url.pathname);
    if (
      url?.pathname.startsWith("/assets/") &&
      url.origin === URL.parse(page.url())?.origin
    )
      errors.push(
        (request.failure()?.errorText ?? "Unavailable shell file") +
          " " +
          url.pathname,
      );
  });
  page.on("response", (r) => {
    if (
      r.status() >= 400 &&
      new URL(r.url()).origin === new URL(page.url()).origin
    )
      errors.push(r.status() + " " + new URL(r.url()).pathname);
  });
  return errors;
}

export async function installArchive(page: Page, site: Site) {
  await page.goto(site.origin + "/settings/package-manager");
  await page.getByRole("tab", { name: "Available" }).click();
  await page.getByRole("button", { name: "Install: issueyard" }).click();
  await expect
    .poll(
      () => site.requests.some((path) => path.endsWith("/browser/index.js")),
      { timeout: 15000 },
    )
    .toBe(true);
  await page
    .getByText("Installed (3)", { exact: false })
    .waitFor({ timeout: 12000 });
  await page.goto(site.origin);
}

type Site = Awaited<ReturnType<typeof serveConnect>>;

/** Connect's own account menu. The package adds nothing to it. */
export async function signInToConnect(page: Page, account: string) {
  await page.getByRole("button", { name: "Open Account" }).click();
  await page.getByRole("button", { name: "Sign in with Renown" }).click();
  await page
    .getByRole("button", { name: "Sign in as " + account })
    .click({ timeout: 30000 });
  // Changing identity starts a separate worker and reopens its local DB.
  await page.waitForFunction(
    () =>
      !!(window as { ph?: { renown?: { user?: unknown } } }).ph?.renown?.user,
    undefined,
    { timeout: 45000 },
  );
}

async function driveDialog(page: Page, site: Site) {
  await page.goto(site.origin);
  await page
    .getByRole("button", { name: "Create New Drive" })
    .first()
    .click({ timeout: 45000 });
}

/** Connect's Add drive, as for a drive of any other package. */
export async function addDrive(page: Page, site: Site, url: string) {
  await driveDialog(page, site);
  await page.getByRole("tab", { name: "Add Drive" }).click();
  await page.getByPlaceholder("Drive URL").fill(url);
  await page.getByRole("button", { name: "Add drive", exact: true }).click();
  await page.getByRole("button", { name: "Add new drive" }).click();
  const id = url.split("/").at(-1)!;
  const listed = (timeout: number) =>
    page.waitForFunction(
      (driveId) =>
        (
          window as { ph?: { drives?: { header: { id: string } }[] } }
        ).ph?.drives?.some((drive) => drive.header.id === driveId),
      id,
      { timeout },
    );
  // Connect lists a drive that a member added only after a reload when the
  // drive arrives before the group that lets them read it.
  for (let reloads = 0; ; reloads++) {
    try {
      await listed(12000);
      break;
    } catch (error) {
      if (reloads === 5) throw error;
      await page.reload();
    }
  }
  await page.goto(site.origin + "/d/" + id);
}

/** An empty Issueyard drive offers to create an organization on a server. */
export async function createDrive(page: Page, site: Site) {
  await driveDialog(page, site);
  await page.getByPlaceholder("Drive name").fill("New organization");
  await page
    .getByRole("button", { name: "Create new drive", exact: true })
    .last()
    .click();
}

export async function installAndOpen(
  page: Page,
  site: Site,
  account: string,
  url: string,
) {
  await installArchive(page, site);
  await signInToConnect(page, account);
  await addDrive(page, site, url);
}

export async function installAndDiscover(
  page: Page,
  site: Site,
  account: string,
) {
  await installArchive(page, site);
  await signInToConnect(page, account);
  await createDrive(page, site);
  await page
    .getByRole("button", { name: "Find workspaces" })
    .click({ timeout: 45000 });
}

/** What a second online visit leaves behind: Connect's service worker keeps the
 * address it opened, and the editor asks for the rest of its package. */
export async function requireOfflineFiles(page: Page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
    timeout: 60000,
  });
  // Connect puts the drive's name in the address after it opens.
  await page
    .locator("[data-slot=sidebar-inner]")
    .first()
    .waitFor({ timeout: 45000 });
  await page.reload();
  // waitForFunction takes the promise of an async check for a pass.
  await expect
    .poll(
      () =>
        page
          .evaluate(async () => {
            const { ph } = window as { ph?: { renown?: { user?: unknown } } };
            if (!ph?.renown?.user) return false;
            if (!document.querySelector(".iy-workspace"))
              return !!document.querySelector("[data-slot=sidebar-inner]");
            const kept = (
              await Promise.all(
                (await caches.keys()).map(async (name) =>
                  (await (await caches.open(name)).keys()).map(
                    ({ url }) => url,
                  ),
                ),
              )
            ).flat();
            const complete = kept
              .filter((url) => url.includes("/offline-assets.json?"))
              .map(async (list) => {
                const { assets } = (await (await fetch(list)).json()) as {
                  assets: Record<string, string>;
                };
                return Object.keys(assets).every((path) =>
                  kept.includes(new URL(path, list).href),
                );
              });
            return (await Promise.all(complete)).includes(true);
          })
          .catch(() => false),
      { timeout: 60000 },
    )
    .toBe(true);
}

export function inspectRemotes(page: Page) {
  return page.evaluate(() => {
    const { ph } = window as unknown as {
      ph: {
        reactorClientModule: {
          reactorModule: { syncModule: { syncManager: ISyncInspector } };
        };
      };
    };
    const { syncManager } = ph.reactorClientModule.reactorModule.syncModule;
    return syncManager.inspectRemotes();
  });
}

/** Reactor drops a connection that fails on its first request. The workspace
 * restores it within 15 seconds of reaching the server again. */
export async function reconnect(page: Page) {
  await expect
    .poll(async () => (await inspectRemotes(page)).length, { timeout: 45000 })
    .toBeGreaterThan(0);
}

/** Chromium's offline emulation affects the page but a SharedWorker can
 * continue to send requests. Gate every connection from just this browser,
 * including the registry, its service worker and its Reactor. */
async function browserNetwork(
  origin: string,
  registryOrigin: string,
  owner: string,
  renown: string,
  otherOwners: string[],
) {
  const owners = [owner, ...otherOwners].map((value) => new URL(value));
  const allowed = new Set([
    origin,
    registryOrigin,
    new URL(renown).origin,
    ...owners.map((url) => url.origin),
  ]);
  const authenticated = new Set<string>();
  let offline = false;
  let blockOwner = false;
  let denyApi = false;
  let deniedRequests = 0;
  let reached = false;
  let expireNext = false;
  let pauseSync = false;
  let expiredRequestRejected = false;
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? "");
    if (
      !url ||
      url.protocol !== "http:" ||
      !allowed.has(url.origin) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      res.writeHead(403).end();
      return;
    }
    if (offline || (blockOwner && url.origin === owner)) {
      res.destroy();
      return;
    }
    if (
      denyApi &&
      url.origin === owner &&
      url.pathname === "/graphql/issueyard"
    ) {
      // The origin is absent from the API allowlist. The independent
      // Reactor endpoint and the owner's public metadata still respond.
      deniedRequests++;
      req.resume();
      res.writeHead(403).end();
      return;
    }
    if (req.headers.authorization) authenticated.add(url.origin);
    const sync =
      url.origin === owner &&
      url.pathname === "/graphql/r" &&
      req.method === "POST";
    if (sync && pauseSync) {
      res.destroy();
      return;
    }
    if (sync) reached = true;
    if (sync && expireNext && req.headers.authorization) {
      expireNext = false;
      // Model a request that reached the authentication gate after its token
      // expired. No operation has run on the owner.
      req.resume();
      const timer = setTimeout(() => {
        expiredRequestRejected = true;
        res
          .writeHead(401, {
            "content-type": "application/json",
            "access-control-allow-origin": origin,
          })
          .end(JSON.stringify({ error: "Verification failed" }));
      }, 200);
      res.once("close", () => clearTimeout(timer));
      return;
    }
    const headers: IncomingHttpHeaders = { ...req.headers, host: url.host };
    delete headers["proxy-connection"];
    const forward = request(
      url,
      { method: req.method, headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    forward.on("error", () => res.destroy());
    res.on("close", () => forward.destroy());
    req.pipe(forward);
  });
  // Chromium uses CONNECT for each owner's WebSocket subscription. Permit
  // only listed loopback owners. Node's closeAllConnections skips upgrades.
  const tunnels = new Set<Duplex>();
  function dropSubscriptions() {
    for (const socket of tunnels) socket.destroy();
    tunnels.clear();
  }
  server.on("connect", (req, socket, head) => {
    const upstream = owners.find((url) => req.url === url.host);
    if (
      offline ||
      blockOwner ||
      pauseSync ||
      !upstream ||
      upstream.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(upstream.hostname)
    ) {
      socket.destroy();
      return;
    }
    tunnels.add(socket);
    const ownerSocket = connect(
      Number(upstream.port),
      upstream.hostname.replace(/^\[|\]$/g, ""),
      () => {
        if (offline || blockOwner || pauseSync || socket.destroyed) {
          ownerSocket.destroy();
          return;
        }
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) ownerSocket.write(head);
        socket.pipe(ownerSocket).pipe(socket);
      },
    );
    const close = () => {
      tunnels.delete(socket);
      socket.destroy();
      ownerSocket.destroy();
    };
    socket.on("error", close).on("close", close);
    ownerSocket.on("error", close).on("close", close);
  });
  await new Promise<void>((done, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  const address = server.address();
  if (!address || typeof address !== "object")
    throw new Error("Cannot start test network");
  function disconnect(value: boolean) {
    if (value && !reached)
      throw new Error(
        "Expected the browser to contact the owner through the test network first",
      );
    offline = value;
    if (offline) {
      dropSubscriptions();
      server.closeAllConnections();
    }
  }
  return {
    sentAuthorizationTo: (origin: string) => authenticated.has(origin),
    expireNextSyncToken() {
      expireNext = true;
      expiredRequestRejected = false;
    },
    get expiredRequestRejected() {
      return expiredRequestRejected;
    },
    set apiDenied(value: boolean) {
      denyApi = value;
    },
    get deniedRequests() {
      return deniedRequests;
    },
    /** Hold the worker behind the authorized issue index on a fresh client. */
    set syncPaused(value: boolean) {
      pauseSync = value;
      if (value) {
        dropSubscriptions();
        server.closeAllConnections();
      }
    },
    /** Allow the CDN during an owner outage to exercise a package upgrade. */
    set ownerOffline(value: boolean) {
      blockOwner = value;
      if (value) dropSubscriptions();
    },
    profile(value = false) {
      disconnect(value);
      return {
        offline: value,
        proxy: {
          server: "http://127.0.0.1:" + address.port,
          bypass: "<-loopback>",
        },
      };
    },
    async setOffline(browser: BrowserContext, value: boolean) {
      disconnect(value);
      await browser.setOffline(value);
    },
    stop: () =>
      new Promise<void>((done) => {
        dropSubscriptions();
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
