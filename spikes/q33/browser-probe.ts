// Opens a page in headless Chromium over the DevTools protocol and reports
// what a signed-out browser sees: console lines, uncaught exceptions, failed
// requests, workers, and the page text after a wait.
//
// Usage: node spikes/q33/browser-probe.ts <url> [seconds] [chromium binary]
// The binary defaults to $CHROMIUM, else the newest Playwright headless shell.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const [url, seconds = "30"] = process.argv.slice(2);
const binaryArg: string | undefined = process.argv[4];
if (!url) {
  console.error(
    "usage: node spikes/q33/browser-probe.ts <url> [seconds] [chromium]",
  );
  process.exit(2);
}

function defaultBinary(): string {
  if (process.env.CHROMIUM) {
    return process.env.CHROMIUM;
  }
  const root = path.join(homedir(), ".cache", "ms-playwright");
  const shell = readdirSync(root)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort()
    .at(-1);
  if (!shell) {
    throw new Error(`no headless shell under ${root}`);
  }
  const dir = path.join(root, shell);
  const platform = readdirSync(dir).find((name) => name.startsWith("chrome-"));
  return path.join(dir, platform ?? "", "chrome-headless-shell");
}

const profile = mkdtempSync(path.join(process.cwd(), ".ph", "probe-profile-"));
const chrome = spawn(
  binaryArg ?? defaultBinary(),
  [
    "--headless",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);

const endpoint = await new Promise<string>((resolve, reject) => {
  let buffer = "";
  chrome.stderr.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
    if (match?.[1]) {
      resolve(match[1]);
    }
  });
  chrome.once("exit", (code) => {
    reject(new Error(`chromium exited ${code}`));
  });
});

const port = new URL(endpoint).port;
const targets = (await (
  await fetch(`http://127.0.0.1:${port}/json/list`)
).json()) as { type: string; webSocketDebuggerUrl: string }[];
const page = targets.find((t) => t.type === "page");
if (!page) {
  throw new Error("no page target");
}

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => {
  socket.addEventListener("open", resolve);
});
let nextId = 0;
const pending = new Map<number, (value: unknown) => void>();
function send(method: string, params: Record<string, unknown> = {}) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => pending.set(id, resolve));
}

const report: string[] = [];
const requests = new Map<string, string>();
/** The fields of the DevTools events this probe reads. */
type Params = {
  type?: string;
  args?: { value?: unknown; description?: string }[];
  exceptionDetails?: { text: string; exception?: { description?: string } };
  requestId?: string;
  request?: { method: string; url: string };
  response?: { status: number };
  errorText?: string;
  targetInfo?: { type: string; url: string };
};
type Message = {
  id?: number;
  method?: string;
  result?: unknown;
  params?: Params;
};

socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data)) as Message;
  if (message.id !== undefined) {
    pending.get(message.id)?.(message.result);
    pending.delete(message.id);
    return;
  }
  const p = message.params ?? {};
  const request = requests.get(p.requestId ?? "");
  switch (message.method) {
    case "Runtime.consoleAPICalled": {
      report.push(
        `console.${p.type}: ${(p.args ?? [])
          .map((a) => a.description ?? JSON.stringify(a.value))
          .join(" ")
          .slice(0, 400)}`,
      );
      break;
    }
    case "Runtime.exceptionThrown": {
      report.push(
        `exception: ${(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "").slice(0, 400)}`,
      );
      break;
    }
    case "Network.requestWillBeSent": {
      requests.set(p.requestId ?? "", `${p.request?.method} ${p.request?.url}`);
      break;
    }
    case "Network.responseReceived": {
      if ((p.response?.status ?? 0) >= 400) {
        report.push(`http ${p.response?.status}: ${request}`);
      }
      break;
    }
    case "Network.loadingFailed": {
      report.push(`failed (${p.errorText}): ${request}`);
      break;
    }
    case "Target.attachedToTarget": {
      report.push(`target: ${p.targetInfo?.type} ${p.targetInfo?.url}`);
      break;
    }
  }
});

await send("Runtime.enable");
await send("Network.enable");
await send("Target.setAutoAttach", {
  autoAttach: true,
  waitForDebuggerOnStart: false,
  flatten: true,
});
await send("Page.enable");
await send("Page.navigate", { url });
await new Promise((resolve) => setTimeout(resolve, Number(seconds) * 1000));
const text = (await send("Runtime.evaluate", {
  expression:
    "document.body ? document.body.innerText.slice(0, 1500) : '(no body)'",
  returnByValue: true,
})) as { result: { value: string } };
const html = (await send("Runtime.evaluate", {
  expression: "document.body ? document.body.innerHTML.length : 0",
  returnByValue: true,
})) as { result: { value: number } };

console.log(report.join("\n"));
console.log(
  `--- page text after ${seconds}s (body html ${html.result.value} chars):`,
);
console.log(text.result.value);
socket.close();
chrome.kill("SIGTERM");
await new Promise((resolve) => chrome.once("exit", resolve));
rmSync(profile, { recursive: true, force: true });
