// Q13, Tauri part: what the desktop shell's window (WebView2 on Windows)
// offers a page for notifications and the badge. Starts `ph run desktop
// dev`, attaches to the window's WebView2 over the DevTools protocol, and
// evaluates the APIs in the window's own page on Connect's origin.
//
//   node --import ./tests/harness/register-native-ts.mjs spikes/q13/tauri-probe.ts
//
// What it can't see: the toast the OS draws and the badge on the taskbar.
// Those are for a person (tauri-probe.js).
import { startDevWindow, CONNECT_URL } from "../q33/window-dev.ts";
import { cleanup, report, requireDevIdentifier } from "../q33/window-lib.ts";

requireDevIdentifier();

/** Runs in the window's page. */
function apiProbe() {
  const settle = <T>(promise: Promise<T>, ms: number) =>
    Promise.race([
      promise.then(
        (value) => ({ settled: "resolved", value }) as const,
        (error: unknown) =>
          ({ settled: "rejected", error: String(error) }) as const,
      ),
      new Promise<{ settled: "pending" }>((resolve) =>
        setTimeout(() => resolve({ settled: "pending" }), ms),
      ),
    ]);
  const w = window as unknown as Record<string, unknown> & {
    phDesktop?: Record<string, unknown>;
  };
  return (async () => {
    const out: Record<string, unknown> = {
      userAgent: navigator.userAgent,
      origin: location.origin,
      secureContext: window.isSecureContext,
      tauriGlobal: typeof w.__TAURI__,
      tauriInternals: typeof w.__TAURI_INTERNALS__,
      phDesktopKeys: w.phDesktop ? Object.keys(w.phDesktop) : null,
      notificationType: typeof Notification,
      setAppBadgeInNavigator: "setAppBadge" in navigator,
      clearAppBadgeInNavigator: "clearAppBadge" in navigator,
    };
    if (typeof Notification === "undefined") return out;
    out.permissionAtStart = Notification.permission;
    out.requestPermission = await settle(
      Notification.requestPermission(),
      4000,
    );
    out.permissionAfterRequest = Notification.permission;
    out.showEvent = await new Promise<string>((resolve) => {
      try {
        const n = new Notification("q13 tauri", { body: "window probe" });
        n.onshow = () => resolve("show");
        n.onerror = () => resolve("error");
        setTimeout(() => resolve("timeout"), 3000);
      } catch (error) {
        resolve(`threw: ${String(error)}`);
      }
    });
    if ("setAppBadge" in navigator) {
      out.setAppBadge = await settle(navigator.setAppBadge(3), 3000);
      out.clearAppBadge = await settle(navigator.clearAppBadge(), 3000);
    }
    return out;
  })();
}

let devWindow: Awaited<ReturnType<typeof startDevWindow>> | undefined;
const result: Record<string, unknown> = {};
try {
  devWindow = await startDevWindow();
  const { page } = devWindow;
  const context = page.context();
  result.pageUrl = page.url();
  result.withoutGrant = await page.evaluate(apiProbe);
  await context.clearPermissions();
  // A click is a user gesture, which a page needs before WebView2 shows its
  // own permission prompt: "pending" here means the prompt is on screen.
  const cdp = await context.newCDPSession(page);
  const gesture = await cdp.send("Runtime.evaluate", {
    expression: `Promise.race([Notification.requestPermission(), new Promise((r) => setTimeout(() => r("pending"), 5000))])`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  result.requestPermissionWithGesture = gesture.result.value;
  await context.grantPermissions(["notifications"], { origin: CONNECT_URL });
  result.withGrant = await page.evaluate(apiProbe);
} catch (error) {
  result.error = String(error);
} finally {
  devWindow?.stop();
}
const cleaned = await cleanup();

const granted = result.withGrant as { showEvent?: string } | undefined;
const record = {
  probe: "q13-tauri-window",
  pass: granted?.showEvent === "show",
  powerhouse: "6.3.0-dev.17",
  shell: "ph-desktop-shell 0.1.2, tauri 2.13.0",
  date: new Date().toISOString().slice(0, 10),
  ...result,
  cleanup: cleaned,
};
report(record);
