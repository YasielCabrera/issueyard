# Q28: CORS on the loopback Switchboard

Checked on 2026-12-01 against Powerhouse `6.3.0-dev.17`, on the `desktop` host in CI mode.

## Question

From a page on another origin, can a script call `/graphql` and a package route on the desktop's loopback Switchboard? Can the host restrict the origins it accepts (CORS), so that such a page is refused? The [16 row](../../docs/specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in) runs the call with the host's CORS setting on and with it off. It passes when the host setting refuses the foreign origin on both paths.

## Setup

1. Start the stack: `node tests/desktop/stack.ts --switchboard-port 17879 --connect-port 16879`.
2. Run `node spikes/q28/cors-probe.ts http://127.0.0.1:17879`.

The probe sends a preflight and a `POST` with `Origin: http://127.0.0.1:16999` to `/graphql` and to `/api/ticket-landia/bootstrap/claim`. It then serves a page on `http://127.0.0.1:16999/` and opens it in headless Chromium with `spikes/q33/browser-probe.ts`. The page sends a `fetch` to each path, once without a bearer token and once with one. Last, it prints the line of the installed `reactor-api` that installs CORS.

## Result: failed

No host setting for CORS exists, so the "on" run can't be made. Every response allows every origin:

```text
OPTIONS /graphql -> 204; access-control-allow-headers: authorization,content-type; access-control-allow-methods: GET,HEAD,PUT,PATCH,POST,DELETE; access-control-allow-origin: *
POST /graphql -> 401; access-control-allow-origin: *
OPTIONS /api/ticket-landia/bootstrap/claim -> 204; (the same headers)
POST /api/ticket-landia/bootstrap/claim -> 401; access-control-allow-origin: *
```

The page on the foreign origin reads every response, with or without a bearer header:

```text
/graphql without a bearer: readable, status 401, body {"error":"Authentication required"}
/graphql with a bearer: readable, status 401, body {"error":"Verification failed"}
/api/ticket-landia/bootstrap/claim without a bearer: readable, status 401, body {"error":"Authentication required"}
/api/ticket-landia/bootstrap/claim with a bearer: readable, status 401, body {"error":"Verification failed"}
```

The cause is in `@powerhousedao/reactor-api/dist/index.mjs:6090`, `this.httpAdapter.setupMiddleware({ bodyLimit: "50mb" })`. The Express adapter passes `corsOptions` to the `cors` package, and `cors(undefined)` answers `Access-Control-Allow-Origin: *`. Neither `config.switchboard` nor an environment variable reaches `corsOptions`. A plugin's `onHttpMounting` gets `ctx.api` after the middleware is in place, and the docs name no hook that adds middleware before it.

What protects the desktop today: `REQUIRE_AUTHENTICATED_CALLER` refuses the tokenless request with `401` before any subgraph sees it, and a page on another origin can't read Connect's Renown session, so it has no valid token to send.

## Decision

The fallback in [13](../../docs/specs/13-open-questions.md) applies, and it is what [14 §2](../../docs/specs/14-security.md#origin) already specifies. The routes and the index subgraph check `Origin` themselves. The claim route does: `subgraphs/ticket-landia/bootstrap-claim.ts` answers `403 ORIGIN_NOT_ALLOWED` to any origin other than the desktop's Connect origin. `/graphql` relies on `REQUIRE_AUTHENTICATED_CALLER` and the token.

The second half of the Q28 question, whether the desktop shell can set its page's CSP at start, needs the Tauri window. It stays open in 13 until chunk 5.
