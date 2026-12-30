# Q34: package routes for callers without a token

**Result on 6.3.0-dev.17: passes.** With `REQUIRE_AUTHENTICATED_CALLER` on, `POST …/agents/pair`, `GET …/agents/pair/<id>` and a `/webhooks/<token>` endpoint answer a caller without a token, with no exempt path set, and GraphQL and a route with the default `auth` still answer `401`. The reason is a finding: the setting guards only GraphQL. A package route, a webhook and a drive endpoint are decided by their own `auth` or by the drive's protection, and the exempt list changes nothing for them. Run on 2026-12-02.

## Question

[13](../../specs/13-open-questions.md) Q34, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): with `REQUIRE_AUTHENTICATED_CALLER` on, call `POST …/agents/pair`, `GET …/agents/pair/<id>` and a `/webhooks/*` path without a token, before and after they are added to the exempt paths. Passes when the three paths answer without a token, and every other path still refuses.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q34), where they still live.

```sh
pnpm spike:q34
```

It takes about 20 seconds, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q34/last-run.json). Ids and the webhook token are fresh on every run; the status codes are the same.

## Setup

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite, the four flags on and the hosted settings of [14 §3](../../specs/14-security.md#3-settings-per-shape): `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION` off, `REQUIRE_AUTHENTICATED_CALLER`, one operator in `ADMINS`. Renown is the [double](../../../tests/harness/renown/).
- [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q34/processor.ts): a factory whose outer function registers, on `module.http`, the routes of [10 "Pairing"](../../specs/10-agent-api.md#pairing) as the agent-gateway factory would, and one webhook family as github-sync would:
  - `POST agents/pair`, `GET agents/pair/:id` and `POST agents/pair/status` (the fallback poll, id in the body), each `auth: "public"`;
  - `POST agents/pairings` with the default `auth` (`"renown"`);
  - `GET agents/whoami` with `auth: "renown-optional"`, to see whether the setting covers routes at all;
  - one webhook endpoint, `verify: { scheme: "none" }`, which answers `202`.
- Two drives: one unprotected, one protected in the permission tables (`setDocumentProtection`), as [Q38](../q38/README.md)'s recipe protects every drive.
- Three rounds on one data directory, so the webhook keeps its token: no exempt path; the exact paths (the pair route, the poll with one id, the body poll, the webhook's path); and the prefixes `…/agents/pair/` and `/webhooks`. Each path is called without a token and with the operator's token.

## Observed

The three rounds gave the same answers:

| Path                                                 | Without a token                    | With a token      |
| ---------------------------------------------------- | ---------------------------------- | ----------------- |
| `POST /api/<package>/agents/pair`                    | 201                                | 201               |
| `GET /api/<package>/agents/pair/<id>`, any id        | 200                                | 200               |
| `POST /api/<package>/agents/pair/status`             | 200                                | 200               |
| `POST /webhooks/<token>`                             | 202, the handler ran               | 202               |
| `POST /webhooks/not-a-token`                         | 404 `Unknown endpoint`             | 404               |
| `POST /api/<package>/agents/pairings` (renown)       | 401 `Authentication required`      | 201               |
| `GET /api/<package>/agents/whoami` (renown-optional) | 200, `caller: null`                | 200, the operator |
| `GET /health`, `GET /ready`                          | 200                                | 200               |
| `POST /graphql`, `POST /graphql/r`                   | 401 `Authentication required`      | 200               |
| `POST /d/<unprotected drive>`                        | 200, the drive's id, slug and name | 200               |
| `POST /d/<protected drive>`                          | 404 `Drive not found`              | 200               |

- The answers didn't change when the paths were exempted, exactly or by prefix. An exempt entry only opens a path that the setting closes, and the setting closes only GraphQL.
- A `renown-optional` route answers an anonymous caller, so the setting doesn't reach package routes at all; the default `renown` route refuses by its own check.
- `/d/<id>` answers an anonymous caller for an unprotected drive and `404` for a protected one: the drive's protection decides, not the setting.
- A webhook reply whose `body` is an object fails the delivery: Switchboard logs `Webhook delivery failed for POST TypeError: The "chunk" argument must be of type string or an instance of Buffer or Uint8Array`. The docs list `body` without a type. A string with `contentType` works.

## Why

From the installed source of `@powerhousedao/reactor-api`:

- `createRequireAuthFetchMiddleware` is the setting's middleware, and its comment says it "covers every mounted subgraph, the supergraph, and the SSE handler". The server passes it only to `graphqlManager.init`.
- Package routes and webhooks are served by `HttpScope`. Its `#authenticate` returns at once for `auth: "public"`, admits an anonymous caller for `renown-optional`, and answers `401` only for `auth: "renown"` with `AUTH_ENABLED` on. `WebhookService` mounts its `:token` route with `auth: "public"`.
- The exempt list is consulted only inside that GraphQL middleware, so an entry for a route path is never read.

## Decision

- **Passes. The fallback of 13 doesn't apply**: no route path joins the exempt list, and the pairing poll keeps its id in the path, `GET …/agents/pair/<pairingId>`.
- **The protection of a route is its own `auth`.** 14 §2 is changed to say that `REQUIRE_AUTHENTICATED_CALLER` covers GraphQL only, that every Issueyard route needing a caller keeps `auth: "renown"`, that no route uses `renown-optional`, and that drive endpoints rely on every drive being protected. 10, 08, 02 and 15 drop their conditional text.
