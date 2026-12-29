import { CLIENT_VERSION } from "../../packages/agent-client/src/version.js";

/** The published package this module was loaded from. The desktop and cloud
 * apps bundle the same code, so they have none. */
function packageRoot() {
  const end = import.meta.url.lastIndexOf("/browser/");
  return end < 0 ? undefined : import.meta.url.slice(0, end + 1);
}

/** Connect imports a package's CSS into a low-priority layer. The editor mounts
 * the same scoped sheet at normal priority while it is open. */
export function workspaceStylesheet() {
  const root = packageRoot();
  return root && root + "style.css";
}

/** Connect's service worker keeps only the package files that a page asked
 * for. Ask for all of them once, so that screens not opened yet work offline. */
export async function keepPackageOffline() {
  const root = packageRoot();
  if (!root || !("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.ready;
  const list = await fetch(root + "offline-assets.json?v=" + CLIENT_VERSION);
  if (!list.ok) return;
  const { assets } = (await list.json()) as { assets: Record<string, string> };
  for (const path of Object.keys(assets)) await fetch(root + path);
}
