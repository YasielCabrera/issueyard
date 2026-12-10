// The desktop window loads Connect from the stack on this computer, so it
// runs no offline service worker (hosts/desktop/host.js turns Connect's off).
// Builds before that registered one, and it serves the build it cached: after
// an update, the old one. This drops such a worker and its caches, then
// reloads once onto the installed build.
(() => {
  if (window.top !== window || !navigator.serviceWorker) return;
  const RELOADED = "ph-desktop-service-worker-dropped";
  navigator.serviceWorker
    .getRegistrations()
    .then(async (registrations) => {
      if (registrations.length === 0) return;
      await Promise.all(registrations.map((registration) => registration.unregister()));
      if (window.caches) {
        for (const key of await caches.keys()) await caches.delete(key);
      }
      if (!navigator.serviceWorker.controller || sessionStorage.getItem(RELOADED)) return;
      sessionStorage.setItem(RELOADED, "1");
      location.reload();
    })
    .catch(() => undefined);
})();
