// Q28, second half: can the desktop shell set its page's CSP at start? Reads
// what the shell is built with (`app.security.csp` in the generated
// tauri.conf.json) and what the desktop Connect serves on its loopback port
// (response headers, any <meta http-equiv>, and whether the window enforces a
// policy: eval, an inline script, a request to a foreign host). Starts
// `ph run desktop dev` and attaches to the window over the DevTools protocol.
//
//   node --import ./tests/harness/register-native-ts.mjs spikes/q28/window-csp.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CONNECT_URL,
  startDevWindow,
  SWITCHBOARD_URL,
} from "../q33/window-dev.ts";
import {
  cleanup,
  report,
  requireDevIdentifier,
  shellDir,
} from "../q33/window-lib.ts";

requireDevIdentifier();

const tauriConf = JSON.parse(
  readFileSync(path.join(shellDir, "tauri.conf.json"), "utf8"),
) as { app?: { security?: { csp?: unknown } } };

async function headersOf(url: string) {
  const response = await fetch(url);
  const names = [
    "content-security-policy",
    "content-security-policy-report-only",
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
    "access-control-allow-origin",
  ];
  return {
    status: response.status,
    ...Object.fromEntries(
      names.map((name) => [name, response.headers.get(name)]),
    ),
  };
}

const result: Record<string, unknown> = {
  tauriConfCsp: tauriConf.app?.security?.csp ?? null,
};
let devWindow: Awaited<ReturnType<typeof startDevWindow>> | undefined;
try {
  devWindow = await startDevWindow();
  result.connectHeaders = {
    "/": await headersOf(`${CONNECT_URL}/`),
    "/onboarding": await headersOf(`${CONNECT_URL}/onboarding`),
  };
  result.switchboardHeaders = await headersOf(`${SWITCHBOARD_URL}/health`);
  const html = await (await fetch(`${CONNECT_URL}/`)).text();
  result.metaHttpEquivInServedHtml = [
    ...html.matchAll(/<meta[^>]+http-equiv[^>]*>/gi),
  ].map((match) => match[0]);
  result.windowEnforcement = await devWindow.page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      violations.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
    let evalWorks = false;
    try {
      // The point of the probe: does the window's policy allow eval?
      // oxlint-disable-next-line typescript/no-implied-eval, typescript/no-unsafe-call
      evalWorks = new Function("return 1")() === 1;
    } catch {
      evalWorks = false;
    }
    const inline = document.createElement("script");
    inline.textContent = "window.__inlineRan = true";
    document.head.append(inline);
    let foreignReached: string;
    try {
      await fetch("https://example.invalid/", { mode: "no-cors" });
      foreignReached = "resolved";
    } catch (error) {
      foreignReached = `rejected: ${String(error)}`;
    }
    return {
      metaTags: [...document.querySelectorAll("meta[http-equiv]")].map(
        (meta) => meta.outerHTML,
      ),
      evalWorks,
      inlineScriptRan:
        (window as unknown as { __inlineRan?: boolean }).__inlineRan === true,
      foreignFetch: foreignReached,
      violations,
    };
  });
} catch (error) {
  result.error = String(error);
} finally {
  devWindow?.stop();
}
const cleaned = await cleanup();

const connectRoot = (
  result.connectHeaders as Record<string, Record<string, unknown>> | undefined
)?.["/"];
report({
  // The probe passes only if the shell could set the page's CSP at start.
  pass: Boolean(connectRoot?.["content-security-policy"]),
  probe: "q28-window-csp",
  powerhouse: "6.3.0-dev.17",
  shell: "ph-desktop-shell 0.1.2, tauri 2.13.0",
  date: new Date().toISOString().slice(0, 10),
  ...result,
  cleanup: cleaned,
});
