# Q13, browser part: Web Notification API and `navigator.setAppBadge`

**Result on 2026-12-04, Windows 11: the API half passes, the visible half is still for a person.** In Chromium, Chrome and Edge a page on `127.0.0.1` with the permission granted gets `show` from `new Notification()` within 30 ms, and `setAppBadge(3)` and `clearAppBadge()` resolve. Firefox shows notifications but has no `setAppBadge`. WebKit has `Notification` but never leaves `default` and fires `error`, and it has no `setAppBadge`. What a script can't see is the OS notification and the taskbar badge, so the checks in [Manual step](#manual-step-a-person-at-the-keyboard) are open.

## Question

[13](../../docs/specs/13-open-questions.md) Q13, browser part, procedure in [16 "Spikes"](../../docs/specs/16-testing-and-verification.md): send a notification with the Web Notification API and call `navigator.setAppBadge` in the target browsers. The Tauri part is for M7.

## Run it

```sh
node --import ./tests/harness/register-native-ts.mjs spikes/q13/run.ts
```

It prints one JSON line per run and writes [`results.json`](results.json). Playwright 1.64's browsers must be installed: `node node_modules/playwright-core/cli.js install chromium firefox webkit`. Chrome and Edge are the installed ones (`channel: "chrome"`, `"msedge"`); a machine without them records `not-launched` for those rows.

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

## Manual step: a person at the keyboard

Needs Chrome or Edge on the desktop and a running Connect (the Connect URL the desktop host prints, or `pnpm dev` once the notifier exists).

1. Open the Connect URL in Chrome or Edge. Install it: address bar install icon, or menu, Cast, save and share, Install page as app (Edge: Apps, Install this site as an app). Open the installed window.
2. In its DevTools console (Ctrl+Shift+I) run `await Notification.requestPermission()` and allow the prompt.
3. Run `new Notification("q13 manual", { body: "visible?" })`. Check that a toast appears in the OS notification area, and note whether it shows while the window is minimized.
4. Run `await navigator.setAppBadge(3)`. Check that the taskbar (Windows) or Dock (macOS) icon of the installed app shows a 3. Run `await navigator.clearAppBadge()` and check that it goes away.
5. On macOS, repeat in Safari 17+ with File, Add to Dock, then open that web app and run steps 2 to 4. Safari's console is in the Develop menu.
6. Record, per browser and OS: toast seen or not, badge seen or not, and any permission prompt wording. Add the result to the Q13 item in [13](../../docs/specs/13-open-questions.md#already-checked-on-630-dev17) and to the manual criterion 11-24.

If a platform shows no badge, 11 "Badges" already says there is none there; the code feature-detects `"setAppBadge" in navigator` and `"Notification" in window`.
