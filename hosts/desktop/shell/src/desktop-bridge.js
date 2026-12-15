// What a page can ask of the shell. Connect's sign-ins look for
// `window.phDesktop` (packages/reactor-browser/src/renown/session.ts) and keep
// their redirect without it, so this runs before any page script.
(() => {
  // The click handlers of shown notifications, by id; the newest 100 are kept.
  const clicks = new Map();
  let lastNotification = 0;
  // The page's handler of `issueyard://` links; the latest one registered.
  let deepLinkHandler = null;
  const takeDeepLinks = async () => {
    if (!deepLinkHandler) return;
    const links = await window.__TAURI_INTERNALS__.invoke("take_deep_links");
    for (const link of links) deepLinkHandler?.(link);
  };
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
    // Issueyard's agent pairing (PATCHES.md).
    bridgeCommand: () => window.__TAURI_INTERNALS__.invoke("bridge_command"),
    connectAgent: ({ server, code, client, workspace }) =>
      window.__TAURI_INTERNALS__.invoke("connect_agent", {
        server,
        code,
        client,
        workspace: workspace ?? null,
      }),
    connectAgentResult: (id) =>
      window.__TAURI_INTERNALS__.invoke("connect_agent_result", { id }),
    // Issueyard's reopening of an agent's session (PATCHES.md).
    thisHost: () => window.__TAURI_INTERNALS__.invoke("this_host"),
    openAgentSession: ({ tool, sessionId, cwd, url, host }) =>
      window.__TAURI_INTERNALS__.invoke("open_agent_session", {
        tool: tool ?? null,
        sessionId: sessionId ?? null,
        cwd: cwd ?? null,
        url: url ?? null,
        host: host ?? null,
      }),
    // Links that came before the handler, then each as it comes.
    onDeepLink: (handler) => {
      deepLinkHandler = handler;
      void takeDeepLinks();
      return () => {
        if (deepLinkHandler === handler) deepLinkHandler = null;
      };
    },
    deepLinkArrived: () => void takeDeepLinks(),
  };
})();
