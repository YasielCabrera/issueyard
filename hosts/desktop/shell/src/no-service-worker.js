// The desktop window loads Connect from the stack on this computer, so it
// runs no offline service worker (hosts/desktop/host.js turns Connect's off).
// Builds before that registered one, and it serves the build it cached: after
// an update, the old one. This drops such a worker and its caches, then
// reloads once onto the installed build.
(() => {
  if (window.top !== window || !navigator.serviceWorker) return;
  const RELOADED = "ph-desktop-service-worker-dropped";
  const dropWorkerCaches = async () => {
    if (!window.caches) return;
    for (const key of await caches.keys()) {
      if (
        key.startsWith("workbox-precache-") ||
        key.startsWith("workbox-runtime-") ||
        key.startsWith("ph-offline-shell:") ||
        ["ph-shell", "ph-runtime-config", "ph-package-cdn", "ph-package-cdn-entry"].includes(key)
      ) await caches.delete(key);
    }
  };
  navigator.serviceWorker
    .getRegistrations()
    .then(async (registrations) => {
      if (registrations.length === 0) {
        if (sessionStorage.getItem(RELOADED) !== "pending") return;
        // A fetch from the previous page can recreate the config cache
        // after unregister() resolves. Finish once the new page has loaded.
        if (document.readyState !== "complete") {
          await new Promise((done) => window.addEventListener("load", done, { once: true }));
        }
        await dropWorkerCaches();
        sessionStorage.setItem(RELOADED, "1");
        return;
      }
      await Promise.all(registrations.map((registration) => registration.unregister()));
      await dropWorkerCaches();
      if (!navigator.serviceWorker.controller || sessionStorage.getItem(RELOADED)) return;
      sessionStorage.setItem(RELOADED, "pending");
      location.reload();
    })
    .catch(() => undefined);
})();
