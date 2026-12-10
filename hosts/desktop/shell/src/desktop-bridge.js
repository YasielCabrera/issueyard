// What a page can ask of the shell. Connect's sign-ins look for
// `window.phDesktop` (packages/reactor-browser/src/renown/session.ts) and keep
// their redirect without it, so this runs before any page script.
(() => {
  // The click handlers of shown notifications, by id; the newest 100 are kept.
  const clicks = new Map();
  let lastNotification = 0;
  window.phDesktop = {
    openExternal: (url) =>
      window.__TAURI_INTERNALS__.invoke("open_external", { url }),
    switchIdentity: () =>
      window.__TAURI_INTERNALS__.invoke("switch_identity"),
    // Issueyard's desktop backup (PATCHES.md).
    pickBackupFolder: () =>
      window.__TAURI_INTERNALS__.invoke("pick_backup_folder"),
    restartStack: (returnTo, message) =>
      window.__TAURI_INTERNALS__.invoke("restart_stack", { returnTo, message }),
    // Issueyard's desktop notifications (PATCHES.md).
    notify: (title, body, onClick) => {
      const id = ++lastNotification;
      clicks.set(id, onClick);
      if (clicks.size > 100) clicks.delete(clicks.keys().next().value);
      return window.__TAURI_INTERNALS__.invoke("show_notification", {
        id,
        title,
        body,
      });
    },
    notificationClicked: (id) => {
      const onClick = clicks.get(id);
      clicks.delete(id);
      onClick?.();
    },
  };
})();
