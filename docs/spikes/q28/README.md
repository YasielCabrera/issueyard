# Q28: CORS on the loopback Switchboard, and the page's CSP

Checked on 2026-12-01 against Powerhouse `6.3.0-dev.17`, on the `desktop` host in CI mode. The CSP half ran on 2026-12-05 in the dev window on Windows 11 ([Result: the CSP half](#result-the-csp-half-failed)). Both halves failed.

## Question

From a page on another origin, can a script call `/graphql` and a package route on the desktop's loopback Switchboard? Can the host restrict the origins it accepts (CORS), so that such a page is refused? The [16 row](../../specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in) runs the call with the host's CORS setting on and with it off. It passes when the host setting refuses the foreign origin on both paths.

## Setup

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q28), where they still live.

1. Start the stack: `node tests/desktop/stack.ts --switchboard-port 17879 --connect-port 16879`.
2. Run `node spikes/q28/cors-probe.ts http://127.0.0.1:17879`.

The probe sends a preflight and a `POST` with `Origin: http://127.0.0.1:16999` to `/graphql` and to `/api/issueyard/bootstrap/claim`. It then serves a page on `http://127.0.0.1:16999/` and opens it in headless Chromium with `spikes/q33/browser-probe.ts`. The page sends a `fetch` to each path, once without a bearer token and once with one. Last, it prints the line of the installed `reactor-api` that installs CORS.

## Result: failed

No host setting for CORS exists, so the "on" run can't be made. Every response allows every origin:

```text
OPTIONS /graphql -> 204; access-control-allow-headers: authorization,content-type; access-control-allow-methods: GET,HEAD,PUT,PATCH,POST,DELETE; access-control-allow-origin: *
POST /graphql -> 401; access-control-allow-origin: *
OPTIONS /api/issueyard/bootstrap/claim -> 204; (the same headers)
POST /api/issueyard/bootstrap/claim -> 401; access-control-allow-origin: *
```

The page on the foreign origin reads every response, with or without a bearer header:

```text
/graphql without a bearer: readable, status 401, body {"error":"Authentication required"}
/graphql with a bearer: readable, status 401, body {"error":"Verification failed"}
/api/issueyard/bootstrap/claim without a bearer: readable, status 401, body {"error":"Authentication required"}
/api/issueyard/bootstrap/claim with a bearer: readable, status 401, body {"error":"Verification failed"}
```

The cause is in `@powerhousedao/reactor-api/dist/index.mjs:6090`, `this.httpAdapter.setupMiddleware({ bodyLimit: "50mb" })`. The Express adapter passes `corsOptions` to the `cors` package, and `cors(undefined)` answers `Access-Control-Allow-Origin: *`. Neither `config.switchboard` nor an environment variable reaches `corsOptions`. A plugin's `onHttpMounting` gets `ctx.api` after the middleware is in place, and the docs name no hook that adds middleware before it.

What protects the desktop today: `REQUIRE_AUTHENTICATED_CALLER` refuses the tokenless request with `401` before any subgraph sees it, and a page on another origin can't read Connect's Renown session, so it has no valid token to send.

## Decision

The fallback in [13](../../specs/13-open-questions.md) applies, and it is what [14 §2](../../specs/14-security.md#origin) already specifies. The routes and the index subgraph check `Origin` themselves. The claim route does: `subgraphs/issueyard/bootstrap-claim.ts` answers `403 ORIGIN_NOT_ALLOWED` to any origin other than the desktop's Connect origin. `/graphql` relies on `REQUIRE_AUTHENTICATED_CALLER` and the token.

The second half of the Q28 question, whether the desktop shell can set its page's CSP at start, ran in the Tauri window and failed too ([below](#result-the-csp-half-failed)).

## Result: the CSP half failed

`node --import ./tests/harness/register-native-ts.mjs spikes/q28/window-csp.ts` starts `ph run desktop dev`, attaches to the window's WebView2 over its DevTools port and reads what the desktop Connect serves and what the window enforces. Powerhouse `6.3.0-dev.17`, `ph-desktop-shell` 0.1.2, Tauri 2.13.0, WebView2 158, on 2026-12-05.

**By source, the shell can't set it.** The generated `tauri.conf.json` has `app.security.csp: null` (`@powerhousedao/desktop` `shell-FYHRx89Y.mjs:1420`), and nothing in the desktop runner or in `ph-desktop-shell` 0.1.2 mentions a CSP. `app.json` has no field for one, and its schema is strict. Tauri applies `csp` only to its own protocol pages, and the window shows Connect from `http://127.0.0.1:6879`, a remote origin to it.

**By probe, Connect already carries a fixed policy, and the shell has no hand in it.** Neither Connect (`/` and `/onboarding`) nor the Switchboard sends a `Content-Security-Policy` header (the Switchboard answers `access-control-allow-origin: *`, the CORS half). Connect's served HTML has one `<meta http-equiv>`, baked at build time (`@powerhousedao/builder-tools` `dist/index.mjs:4411`; `ph run connect serve` only appends the package registry's origin):

```text
script-src 'self' 'unsafe-inline' 'unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'self';
```

It has no `default-src`, `connect-src`, `img-src` or `frame-ancestors`, so nothing restricts the hosts the window fetches (a fetch to a foreign host failed on DNS, with no violation event). In the window, `new Function("return 1")()` works, an injected inline script runs, and no `securitypolicyviolation` event fires. `script-src 'self'` isn't in force either: it carries `'unsafe-inline'` and `'unsafe-eval'`.

## Decision for the CSP half

The fallback in [13](../../specs/13-open-questions.md) is `connect-src` allowing `https` hosts plus the loopback Switchboard, relying on `script-src 'self'` and the sanitizer. Neither half of that exists: no setting adds `connect-src` to the desktop build, and the `script-src` it would rely on allows inline scripts and `eval`. [14 §8](../../specs/14-security.md#8-input-handling) must say what the desktop serves today, and the missing `connect-src` and the loose `script-src` go to 13 as a finding for M9 hardening. A change would be in `builder-tools`'s baked policy or a Connect build option, not in the shell. Nothing else in the specs depends on it.
