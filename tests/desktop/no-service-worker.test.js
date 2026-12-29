import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const script = readFileSync(
  new URL(
    "../../hosts/desktop/shell/src/no-service-worker.js",
    import.meta.url,
  ),
  "utf8",
);

function desktopWindow(controlled) {
  const keys = new Set();
  const caches = {
    keys: async () => [...keys],
    delete: async (key) => keys.delete(key),
  };
  const session = new Map();
  const window = Object.assign(new EventTarget(), { caches });
  window.top = window;
  const reload = vi.fn();
  const unregister = vi.fn(async () => true);
  async function start(readyState = "complete") {
    runInNewContext(script, {
      caches,
      window,
      document: { readyState },
      location: { reload },
      sessionStorage: {
        getItem: (key) => session.get(key) ?? null,
        setItem: (key, value) => session.set(key, value),
      },
      navigator: {
        serviceWorker: {
          controller: controlled ? {} : null,
          getRegistrations: async () => (controlled ? [{ unregister }] : []),
        },
      },
    });
    await setImmediate();
    controlled = false;
  }
  return { start, keys, reload, unregister, window };
}

it("rechecks a retired worker's last config write after one desktop reload", async () => {
  const app = desktopWindow(true);
  const shell = "ph-offline-shell:old";
  app.keys.add(shell);
  app.keys.add("workbox-precache-v2-http://127.0.0.1:16879/");
  await app.start();
  expect(app.unregister).toHaveBeenCalledOnce();
  expect(app.reload).toHaveBeenCalledOnce();
  expect(app.keys.size).toBe(0);

  // The controlled page requested powerhouse.config.json before it closed.
  // Its worker can finish opening the cache after unregister() resolves.
  await app.start("loading");
  app.keys.add(shell);
  app.keys.add("other-app");
  app.window.dispatchEvent(new Event("load"));
  await setImmediate();
  expect([...app.keys]).toEqual(["other-app"]);
  app.keys.add(shell);
  await app.start();
  expect([...app.keys]).toEqual(["other-app", shell]);
  expect(app.reload).toHaveBeenCalledOnce();
});

it("keeps unrelated caches and leaves a normal desktop start alone", async () => {
  const upgraded = desktopWindow(true);
  upgraded.keys.add("other-app");
  upgraded.keys.add("ph-runtime-config");
  await upgraded.start();
  expect([...upgraded.keys]).toEqual(["other-app"]);

  const current = desktopWindow(false);
  current.keys.add("ph-runtime-config");
  await current.start();
  expect([...current.keys]).toEqual(["ph-runtime-config"]);
  expect(current.reload).not.toHaveBeenCalled();
});
