// Q13, Tauri part, the half a script can't see. Paste this into the console of
// the desktop window's DevTools (right-click, Inspect: the shell enables the
// `devtools` feature; PH_WIN_DEVTOOLS=1 opens them at start), on Windows,
// macOS and Linux. It fires one notification and sets the badge to 3 for ten
// seconds. Then record what you saw: the toast (shown or not, and whether it
// shows while the window is minimized), the badge on the taskbar or dock icon,
// and the permission prompt, if one appeared.
(async () => {
  const seen = {
    notification: typeof Notification,
    setAppBadge: "setAppBadge" in navigator,
    permissionAtStart:
      typeof Notification === "undefined" ? null : Notification.permission,
  };
  if (typeof Notification !== "undefined") {
    seen.permissionAfterRequest = await Notification.requestPermission();
    await new Promise((resolve) => {
      const n = new Notification("q13 window", { body: "visible in the OS?" });
      n.onshow = () => resolve((seen.event = "show"));
      n.onerror = () => resolve((seen.event = "error"));
      setTimeout(() => resolve((seen.event ??= "timeout")), 3000);
    });
  }
  if (seen.setAppBadge) {
    try {
      await navigator.setAppBadge(3);
      seen.badge = "resolved";
    } catch (error) {
      seen.badge = String(error);
    }
    setTimeout(() => navigator.clearAppBadge(), 10_000);
  }
  console.log(JSON.stringify(seen, null, 2));
})();
