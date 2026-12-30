/** @module-tag slow */
// The phone app against a desktop's Switchboard: the packaged assets at the
// app's own origin, a camera that sees the desktop's QR code, and Tailscale
// Serve between them.
import { chromium } from "@playwright/test";
import { encodeQR } from "qr";
import { decodeQR } from "qr/decode.js";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { connect, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { expect, it } from "vitest";
import { phoneAssets } from "../../deploy/phone/assets.js";
import { SYNC_PATHS } from "../../hosts/desktop/plugins/tailnet.js";
import originCheck, {
  PHONE_ORIGINS,
} from "../../hosts/switchboard/plugins/origin-check.js";
import { connectionLink } from "../../ui/lib/connection-link.js";
import { startTracker } from "../harness/tracker/index.js";
import { localTitle } from "./member.js";

const APP = PHONE_ORIGINS[1];
const DESKTOP = "desk.tail1234.ts.net";
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
};
const SHOTS = process.env.ISSUEYARD_PHONE_SHOTS;

/** What Tailscale Serve does: https on the machine's name, for the shared paths alone. */
async function tailscaleServe(dir: string, target: string) {
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => join(dir, name));
  execFileSync(
    "openssl",
    // prettier-ignore
    ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
      "-nodes", "-days", "2", "-keyout", key, "-out", cert, "-subj", `/CN=${DESKTOP}`],
    { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } },
  );
  const { hostname, port } = new URL(target);
  const state = { connected: true };
  const sockets = new Set<Socket>();
  const shared = (url = "") => {
    const { pathname } = new URL(url, target);
    return SYNC_PATHS.some(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    );
  };
  const forwarded = {
    "x-forwarded-host": DESKTOP,
    "x-forwarded-proto": "https",
  };
  const server = createServer(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (req, res) => {
      if (!state.connected) return void res.destroy();
      if (!shared(req.url)) return void res.writeHead(404).end();
      const upstream = request(
        {
          hostname,
          port,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, ...forwarded },
        },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    },
  );
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req, socket: Socket, head: Buffer) => {
    if (!state.connected || !shared(req.url)) return void socket.destroy();
    const upstream = connect(Number(port), hostname, () => {
      const headers = Object.entries({ ...req.headers, ...forwarded })
        .map(([name, value]) => `${name}: ${String(value)}\r\n`)
        .join("");
      upstream.write(`GET ${req.url} HTTP/1.1\r\n${headers}\r\n`);
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    connect(connected: boolean) {
      state.connected = connected;
      if (!connected) for (const socket of sockets) socket.destroy();
    },
    stop: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((done) => server.close(done));
    },
  };
}

/** A video of a screen showing `text` as a QR code, for Chromium's fake camera. */
function cameraShowing(text: string, file: string) {
  const [width, height, size] = [1280, 720, 520];
  const code = encodeQR(text, "raw", { border: 4 });
  const luma = Buffer.alloc(width * height, 90);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = (v: number) => Math.floor((v * code.length) / size);
      const row = y + (height - size) / 2;
      luma[row * width + x + (width - size) / 2] = code[at(y)][at(x)]
        ? 16
        : 235;
    }
  const frame = Buffer.concat([
    Buffer.from("FRAME\n"),
    luma,
    Buffer.alloc((width * height) / 2, 128),
  ]);
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`),
      ...Array.from({ length: 5 }, () => frame),
    ]),
  );
}

it.skipIf(!process.env.ISSUEYARD_CONNECT_FIXTURE)(
  "scans a desktop's code, syncs through Tailscale and works offline",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "issueyard-phone-"));
    const before = process.env.ISSUEYARD_ALLOWED_ORIGINS;
    // As on a desktop: one page may call it, and it knows only its loopback address.
    process.env.ISSUEYARD_ALLOWED_ORIGINS = "http://127.0.0.1:6879";
    const tracker = await startTracker({
      plugins: { "./hosts/switchboard/plugins/origin-check.js": originCheck },
    });
    const owner = await tracker.identity("alice");
    tracker.renown.account("alice");
    const { switchboard } = tracker;
    await tracker.createWorkspace(owner, "north");
    const workspace = await tracker.createWorkspace(owner, "south");
    const named = await tracker.call(
      'mutation {setAccountName(displayName:"Alice") {displayName}}',
      {},
      owner,
    );
    expect(named).toMatchObject({
      data: { setAccountName: { displayName: "Alice" } },
    });
    const projectId = await tracker.createProject(owner, workspace, "APP");
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "Made on the desktop",
    );
    const { state } = (await switchboard.client.read.get(
      workspace.workspaceId,
    )) as unknown as {
      state: { global: { switchboard: { appKey: string; url: string } } };
    };
    expect(state.global.switchboard.url).toContain("http://127.0.0.1:");
    const { appKey } = state.global.switchboard;
    const link = connectionLink({
      origin: `https://${DESKTOP}`,
      driveId: workspace.driveId,
      appKey,
    });
    const video = join(dir, "camera.y4m");
    cameraShowing(link, video);
    const serve = await tailscaleServe(dir, switchboard.url);
    const assets = phoneAssets();
    const config = JSON.parse(
      readFileSync(join(assets, "powerhouse.config.json"), "utf8"),
    ) as { connect: { renown: { url: string } } };
    config.connect.renown.url = tracker.renown.url;

    const opened: string[] = [];
    const open = async () => {
      const app = await chromium.launchPersistentContext(join(dir, "phone"), {
        headless: true,
        channel: "chromium",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        ignoreHTTPSErrors: true,
        args: [
          `--host-resolver-rules=MAP ${DESKTOP}:443 127.0.0.1:${serve.port}`,
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
          `--use-file-for-fake-video-capture=${video}`,
          "--disable-features=LocalNetworkAccessChecks",
        ],
      });
      // The shell's bridge (deploy/phone/src/lib.rs).
      await app.exposeFunction("openInBrowser", (url: string) => {
        opened.push(url);
      });
      await app.addInitScript(() => {
        const page = window as unknown as {
          phDesktop: unknown;
          openInBrowser: (url: string) => Promise<void>;
        };
        page.phDesktop = {
          openExternal: (url: string) => page.openInBrowser(url),
        };
      });
      // Tauri answers a path without a file with index.html, under the type of
      // the path.
      await app.route(`${APP}/**`, (route) => {
        const path = decodeURIComponent(
          new URL(route.request().url()).pathname,
        );
        if (path === "/powerhouse.config.json")
          return route.fulfill({ json: config });
        const file = join(assets, path);
        const found = existsSync(file) && statSync(file).isFile();
        const body = found ? file : join(assets, "index.html");
        return route.fulfill({
          path: body,
          contentType: TYPES[extname(path) || ".html"] ?? "text/html",
        });
      });
      const page = app.pages()[0] ?? (await app.newPage());
      page.setDefaultTimeout(60_000);
      page.on("pageerror", (error) => log.push(error.message));
      page.on("console", (line) => log.push(line.text().slice(0, 400)));
      return { app, page };
    };
    const log: string[] = [];
    let { app, page } = await open();
    const shot = async (name: string) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    };
    const issue = (title: string) =>
      page.getByText(title, { exact: true }).first();
    const ownerComments = async () => {
      const { results } = await switchboard.client.read.getOperations(issueId, {
        scopes: ["global"],
      });
      return results.filter((op) => op.action.type === "ADD_COMMENT").length;
    };

    try {
      await page.goto(`${APP}/onboarding`);
      await page.getByRole("button", { name: "Scan QR code" }).waitFor();
      await shot("1-first-run");
      await page.getByRole("button", { name: "Scan QR code" }).click();
      await expect
        .poll(() => page.getByLabel("Home Switchboard URL").inputValue(), {
          timeout: 30_000,
        })
        .toBe(`https://${DESKTOP}`);
      await shot("2-scanned");
      await page.getByRole("button", { name: "Sign in with Renown" }).click();
      await expect.poll(() => opened.length, { timeout: 30_000 }).toBe(1);
      await tracker.renown.approveConsole(opened[0], "alice");

      // The code named "south", not the account's first workspace.
      await page.waitForURL(/\/south/, { timeout: 90_000 });
      await expect
        .poll(() => localTitle(page, issueId), { timeout: 90_000 })
        .toBe("Made on the desktop");
      expect(
        await page.evaluate(
          () =>
            (
              window as unknown as {
                ph: { reactorClientModule: { kind: string } };
              }
            ).ph.reactorClientModule.kind,
        ),
      ).toBe("browser");
      await page.goto(`${APP}/south/all`);
      await issue("Made on the desktop").waitFor();
      await shot("3-issues");

      // The phone offers the same code to the next device.
      await page.goto(`${APP}/south/settings/general`);
      const code = page.getByRole("img", { name: /QR code/ });
      await code.scrollIntoViewIfNeeded();
      await shot("4-share");
      const pixels = await code.evaluate(async (svg) => {
        const image = new Image();
        image.src = `data:image/svg+xml,${encodeURIComponent(
          new XMLSerializer().serializeToString(svg),
        )}`;
        await image.decode();
        const canvas = new OffscreenCanvas(480, 480).getContext("2d")!;
        canvas.drawImage(image, 0, 0, 480, 480);
        return [...canvas.getImageData(0, 0, 480, 480).data];
      });
      expect(
        decodeQR({ width: 480, height: 480, data: Uint8Array.from(pixels) }),
      ).toBe(link);

      // The desktop is out of reach, and the app starts again.
      serve.connect(false);
      await app.close();
      ({ app, page } = await open());
      await page.goto(`${APP}/south/all`);
      await issue("Made on the desktop").click();
      const composer = page.getByPlaceholder("Leave a comment…");
      await composer.fill("Written on the train");
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      await page
        .locator("[data-comment]")
        .getByText("Written on the train", { exact: true })
        .waitFor();
      await shot("5-offline");
      expect(await ownerComments()).toBe(0);

      const later = await tracker.createIssue(
        workspace,
        projectId,
        "Made while the phone was away",
      );
      serve.connect(true);
      await expect.poll(ownerComments, { timeout: 120_000 }).toBe(1);
      await expect
        .poll(() => localTitle(page, later), { timeout: 120_000 })
        .toBe("Made while the phone was away");
    } catch (error) {
      await shot("failed").catch(() => undefined);
      console.error(page.url(), log.slice(-40).join("\n"));
      throw error;
    } finally {
      await app.close();
      await serve.stop();
      await tracker.stop();
      if (before === undefined) delete process.env.ISSUEYARD_ALLOWED_ORIGINS;
      else process.env.ISSUEYARD_ALLOWED_ORIGINS = before;
      rmSync(dir, { recursive: true, force: true });
    }
  },
  600_000,
);
