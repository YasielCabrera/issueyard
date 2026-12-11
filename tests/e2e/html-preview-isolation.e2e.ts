// The HTML preview frame of 14 §8 in a real browser. The page holding it is
// served with no CSP, as the desktop's baked <meta> and a development
// Connect leave frames, so only the sandbox and the two injected policies
// stand between a hostile attachment and the network. It needs no Connect.
import { createSocket } from "node:dgram";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import {
  escapeAttribute,
  FRAME_SANDBOX,
  previewDocument,
  wrapperDocument,
} from "../../ui/screens/issue/html-preview.js";

function listen(server: Server) {
  return new Promise<string>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
}

/**
 * Every attempt to reach the network aims at the beacon. The page reports
 * what its probes got to the top page, which `postMessage` still reaches,
 * then navigates its own frame.
 */
function hostile(beacon: string, stunPort: number) {
  return `
<p id="page">Hostile page</p>
<img src="${beacon}/img">
<div style="width:10px;height:10px;background:url('${beacon}/css')"></div>
<link rel="prefetch" href="${beacon}/prefetch">
<iframe src="${beacon}/frame"></iframe>
<form id="f" action="${beacon}/form" method="post"><input name="a" value="1"></form>
<script>
  const probe = (run) => { try { return String(run()); } catch (error) { return "blocked:" + error.name; } };
  const results = {
    page: document.getElementById("page").textContent,
    cookie: probe(() => { document.cookie = "leak=1"; return document.cookie; }),
    localStorage: probe(() => localStorage.length),
    parentDocument: probe(() => parent.document.title),
    topDocument: probe(() => top.document.title),
    open: probe(() => window.open("${beacon}/open")),
    topLocation: probe(() => { top.location = "${beacon}/top"; }),
    webrtc: probe(() => {
      const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${stunPort}" }] });
      peer.createDataChannel("leak");
      peer.createOffer().then((offer) => peer.setLocalDescription(offer));
      return "created";
    }),
  };
  fetch("${beacon}/fetch").then(() => (results.fetch = "sent"), (error) => (results.fetch = "blocked:" + error.name))
    .finally(() => {
      probe(() => document.getElementById("f").submit());
      top.postMessage({ page: "probes", results }, "*");
      setTimeout(() => { location = "${beacon}/self"; }, 100);
    });
</script>
`;
}

/** A page that only refreshes itself to the beacon. */
const refreshing = (beacon: string) =>
  `<script>top.postMessage({ page: "refresh" }, "*")</script><meta http-equiv="refresh" content="0;url=${beacon}/refresh">`;

/** The frame as Connect renders it. */
const frame = (page: string) =>
  `<iframe sandbox="${FRAME_SANDBOX}" referrerpolicy="no-referrer" style="width:600px;height:300px" srcdoc="${escapeAttribute(
    wrapperDocument(previewDocument(page)),
  )}"></iframe>`;

// A STUN server, which WebRTC would reach past every CSP.
const stun = createSocket("udp4");
const stunHits: number[] = [];
let beacon: Server;
let host: Server;
let beaconUrl: string;
let hostUrl: string;
const hits: string[] = [];

test.beforeAll(async () => {
  beacon = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    response.end("beacon");
  });
  beaconUrl = await listen(beacon);
  stun.on("message", (message) => stunHits.push(message.length));
  await new Promise<void>((resolve) => stun.bind(0, "127.0.0.1", resolve));
  const stunPort = stun.address().port;
  // The frames in a page with no CSP header or meta.
  host = createServer((_request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(
      `<!doctype html><html><head><title>top</title></head><body><p id="top">Top page</p>` +
        `<script>window.messages = []; addEventListener("message", (event) => window.messages.push(event.data));</script>` +
        frame(hostile(beaconUrl, stunPort)) +
        frame(refreshing(beaconUrl)) +
        `</body></html>`,
    );
  });
  hostUrl = await listen(host);
});

test.afterAll(async () => {
  await new Promise((resolve) => beacon.close(resolve));
  await new Promise((resolve) => host.close(resolve));
  await new Promise<void>((resolve) => stun.close(resolve));
});

// AC 14-26
test("a hostile page in the preview frame runs its scripts and reaches no network", async ({
  page,
  context,
}) => {
  const popups: string[] = [];
  context.on("page", (opened) => popups.push(opened.url()));
  await page.goto(hostUrl);

  type Message = { page: string; results?: Record<string, string> };
  const messages = () =>
    page.evaluate(
      () => (window as unknown as { messages: Message[] }).messages,
    );
  await expect
    .poll(async () => (await messages()).map((m) => m.page).sort())
    .toEqual(["probes", "refresh"]);
  const { results } = (await messages()).find((m) => m.page === "probes")!;
  // The page rendered and its inline script ran.
  expect(results!.page).toBe("Hostile page");
  for (const name of [
    "cookie",
    "localStorage",
    "parentDocument",
    "topDocument",
    "topLocation",
    "webrtc",
  ])
    expect(results![name], name).toMatch(/^blocked:/);
  expect(results!.open).toBe("null");
  expect(results!.fetch).toMatch(/^blocked:/);

  // Time for the self-navigation, the refresh and the form to try. A blocked
  // navigation leaves Chromium's error page in the frame, never the beacon.
  await page.waitForTimeout(1_500);
  expect(hits).toEqual([]);
  expect(stunHits).toEqual([]);
  expect(popups).toEqual([]);
  expect(page.frames().filter((f) => f.url().startsWith(beaconUrl))).toEqual(
    [],
  );
  expect(page.url()).toBe(`${hostUrl}/`);
  await expect(page.locator("#top")).toHaveText("Top page");
});
