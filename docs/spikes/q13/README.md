# Q13: Web Notification API and `navigator.setAppBadge`, in browsers and in the Tauri window

**Result on 2026-12-04, Windows 11: the API half passes, the visible half is still for a person.** In Chromium, Chrome and Edge a page on `127.0.0.1` with the permission granted gets `show` from `new Notification()` within 30 ms, and `setAppBadge(3)` and `clearAppBadge()` resolve. Firefox shows notifications but has no `setAppBadge`. WebKit has `Notification` but never leaves `default` and fires `error`, and it has no `setAppBadge`. What a script can't see is the OS notification and the taskbar badge, so the checks in [Manual step](#manual-step-in-a-browser-a-person-at-the-keyboard) are open.

## Question

[13](../../specs/13-open-questions.md) Q13, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md): send a notification with the Web Notification API and call `navigator.setAppBadge` in the target browsers, then in the generated desktop shell's window. The browser part is the first half of this README; the Tauri part, run on 2026-12-05, is [below](#tauri-part-the-generated-desktop-shells-window-windows-2026-12-05).

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q13), where they still live.

```sh
node --import ./tests/harness/register-native-ts.mjs spikes/q13/run.ts
```

It prints one JSON line per run and writes [`results.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q13/results.json). Playwright 1.64's browsers must be installed: `node node_modules/playwright-core/cli.js install chromium firefox webkit`. Chrome and Edge are the installed ones (`channel: "chrome"`, `"msedge"`); a machine without them records `not-launched` for those rows.

## What it does

For Chromium (Playwright's build), Chrome, Edge, Firefox and WebKit, headless and headed, with the permission granted by `context.grantPermissions(["notifications"])` and with it left alone, it opens a page served from `127.0.0.1` (a secure context) and records:

- `"Notification" in window` and `Notification.permission`.
- Whether `new Notification("q13")` fires `show` within 3 s (`fired`, `error` or `timeout`).
- `"setAppBadge" in navigator` and `"clearAppBadge" in navigator`.
- Whether `await navigator.setAppBadge(3)` and `clearAppBadge()` resolve or throw.

## Results (Windows 11, 2026-12-04, permission granted)

| Browser  | Version                           | Mode                | `Notification` | Permission                                            | `show`              | `setAppBadge` / `clearAppBadge` |
| -------- | --------------------------------- | ------------------- | -------------- | ----------------------------------------------------- | ------------------- | ------------------------------- |
| Chromium | 156.0.8078.4                      | headed              | yes            | granted                                               | fired, 28 ms        | resolved / resolved             |
| Chromium | 156.0.8078.4                      | headless            | yes            | denied (headless shell refuses, even after the grant) | error               | resolved / resolved             |
| Chrome   | 158.0.8127.108                    | headed and headless | yes            | granted                                               | fired, 2 and 11 ms  | resolved / resolved             |
| Edge     | 158.0.4370.45                     | headed and headless | yes            | granted                                               | fired, 21 and 18 ms | resolved / resolved             |
| Firefox  | 157.0                             | headed and headless | yes            | granted                                               | fired, 50 and 88 ms | missing / missing               |
| WebKit   | 27.2 (Playwright's Windows build) | headed and headless | yes            | default (the grant is accepted but changes nothing)   | error               | missing / missing               |

Without the grant every browser stays at `default` (Chromium headless: `denied`) and `show` is `error`, as the spec expects: nothing shows until the user allows it.

## What the result does not prove

- `show` fires when the browser accepts the notification, not when the OS draws it. A person has to see the toast.
- `setAppBadge` resolving in a plain tab does not mean a badge appears. Chrome and Edge draw the badge only for an installed app (PWA); in a tab the call resolves and does nothing visible.
- WebKit here is Playwright's Windows build, not Safari. Safari on macOS (web apps, macOS 14+) has its own notification and badge behavior that this run can't reach.
- The 11 "Desktop notifications" rules (focus, bursts, click) belong to the lane that builds them; this spike only checks the APIs.

## Tauri part: the generated desktop shell's window, Windows, 2026-12-05

**Result: the APIs exist in the window, but the page can't get permission on its own, and the toast and the badge are still for a person.** Powerhouse `6.3.0-dev.17`, `ph-desktop-shell` 0.1.2, Tauri 2.13.0, WebView2 158 (`Chrome/158 Edg/158`), the window of `ph run desktop dev` on `http://127.0.0.1:6879`.

```sh
node --import ./tests/harness/register-native-ts.mjs spikes/q13/tauri-probe.ts
```

The probe starts the dev window with WebView2's DevTools port open (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`), attaches Playwright to it and evaluates in the window's own page. `tauri-driver` with an `msedgedriver` wasn't needed: the DevTools attach reaches the same page and runs the same evaluations, with no driver to match to WebView2's version. On Linux and macOS, where WebKitGTK and WKWebView have no such port, a person pastes [`tauri-probe.js`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q13/tauri-probe.js) into the window's DevTools (the shell enables the `devtools` feature).

| In the window                                                                       | Result                                                                            |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `typeof Notification`, `"setAppBadge" in navigator`, `"clearAppBadge" in navigator` | `function`, `true`, `true`                                                        |
| `window.__TAURI__`                                                                  | `undefined` (`withGlobalTauri` is off); `window.__TAURI_INTERNALS__` is an object |
| `window.phDesktop`                                                                  | `openExternal`, `switchIdentity`, `update`; nothing for notifications or a badge  |
| `Notification.permission` at start                                                  | `default`                                                                         |
| `Notification.requestPermission()`                                                  | `denied`, at once, with no prompt; the same from a call carrying a user gesture   |
| `new Notification()` after that                                                     | `error`                                                                           |
| After the DevTools protocol grants `notifications` for the origin                   | `granted`, `new Notification()` fires `show`                                      |
| `navigator.setAppBadge(3)` and `clearAppBadge()`                                    | both resolve, in every case                                                       |

What this shows:

- **No Tauri notification plugin.** `ph-desktop-shell` 0.1.2 depends on `tauri-plugin-shell`, `-single-instance` and `-updater` only, so the "Tauri notification plugin" row of [11](../../specs/11-notifications-and-dashboards.md#desktop-notifications) can't hold with the generated shell. The shell sets no WebView2 permission handler either (`wry` 0.58.2 only installs one when the app passes `permission_handler`).
- **The Web Notification API is the only path, and in this run it starts at `denied`.** Without a grant the page's own `requestPermission()` answers `denied` and nothing shows. Spec 11's fallback for the notification row is this API ([13](../../specs/13-open-questions.md): "desktop notifications fall back to the browser Notification API"), so what is left is whether permission can be obtained. Whether a person ever sees WebView2's own prompt in the real window, rather than only in this scripted attach, is the first manual step below. If it stays `denied`, the desktop app shows no OS notifications until `ph-desktop-shell` passes a WebView2 permission handler or a notification plugin, which is an upstream request. The in-app inbox is unaffected.
- **`setAppBadge` resolves but proves nothing.** WebView2 exposes it and resolves it, and in a plain tab Chrome and Edge draw nothing. Whether the Windows taskbar icon of the Tauri window shows a 3 is a person's check. The same API on macOS (WKWebView) and Linux (WebKitGTK) wasn't run: neither can be attached by a script from here.
- Decision D8 holds: the shell isn't forked. A request to add `tauri-plugin-notification` to `ph-desktop-shell` is for the lead to send.

Not run: Linux (WebKitGTK in Docker, the optional half-day) and macOS.

## Manual step in the Tauri window

On each OS, in the installed or dev window: open DevTools, paste `tauri-probe.js`, and record the permission result and any prompt (a prompt that appears here, where the script saw none, changes the first bullet above), whether a toast showed (and whether it shows while the window is minimized), and whether the taskbar or dock icon shows the 3. That is the Tauri part of criterion 11-24. The installed app can't run until the shell's start gate is fixed ([docs/spikes/q33](../q33/README.md#the-installed-app-never-starts-its-stack-fails)), so use `ph run desktop dev` until then.

## Manual step in a browser: a person at the keyboard

Needs Chrome or Edge on the desktop and a running Connect (the Connect URL the desktop host prints, or `pnpm dev` once the notifier exists).

1. Open the Connect URL in Chrome or Edge. Install it: address bar install icon, or menu, Cast, save and share, Install page as app (Edge: Apps, Install this site as an app). Open the installed window.
2. In its DevTools console (Ctrl+Shift+I) run `await Notification.requestPermission()` and allow the prompt.
3. Run `new Notification("q13 manual", { body: "visible?" })`. Check that a toast appears in the OS notification area, and note whether it shows while the window is minimized.
4. Run `await navigator.setAppBadge(3)`. Check that the taskbar (Windows) or Dock (macOS) icon of the installed app shows a 3. Run `await navigator.clearAppBadge()` and check that it goes away.
5. On macOS, repeat in Safari 17+ with File, Add to Dock, then open that web app and run steps 2 to 4. Safari's console is in the Develop menu.
6. Record, per browser and OS: toast seen or not, badge seen or not, and any permission prompt wording. Add the result to the Q13 item in [13](../../specs/13-open-questions.md#already-checked-on-630-dev17) and to the manual criterion 11-24.

If a platform shows no badge, 11 "Badges" already says there is none there; the code feature-detects `"setAppBadge" in navigator` and `"Notification" in window`.
