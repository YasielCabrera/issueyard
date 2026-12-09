# Rehearsal results

**A rehearsal, not a staging pass.** The stack was `deploy/compose.yaml` with
`deploy/rehearsal/compose.yaml` on one Windows machine (Docker Desktop, 8 CPUs,
7.6 GB) that three other lanes loaded at the same time; the Renown double
stood in for Renown, Caddy's own CA for Let's Encrypt, S3Mock for the bucket,
and a listener in the test process for the alert destination. Powerhouse
6.3.0-dev.17, 2026-12-06, base commit 946761f. The images took 95 minutes to
build (`tsc` 24 min, the Connect bundle 38 min). Nothing here proves B2 (a
domain), B3 (a managed Postgres), B4 (a real bucket and its CORS) or B5 (an
alert destination).

The suite ran in three passes against one stack (`deploy/rehearsal/run.sh`,
then `--keep` for the monitoring fixes). Each result below is from the last
pass that ran the test.

| Criterion | Test                                                                                                                                                                                                                                                                                           | Result                                                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15-1      | `/ready` within 60 s of a start                                                                                                                                                                                                                                                                | **Failed**: 108 s and 131 s on the loaded machine. Not a verdict on the image; rerun on a quiet host                                                                                                                              |
| 15-1      | `--explain drives` names the declared drives                                                                                                                                                                                                                                                   | Passed                                                                                                                                                                                                                            |
| 15-1      | A start without `PH_ATTACHMENT_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY_ID` or `_SECRET_ACCESS_KEY` fails and names it                                                                                                                                                                 | Passed (5)                                                                                                                                                                                                                        |
| 15-1      | A start without `PH_REACTOR_DATABASE_URL`, `DATABASE_URL` or `TICKET_LANDIA_ALLOWED_ORIGINS` fails and names it                                                                                                                                                                                | **Failed** (3): the Switchboard starts. See "Findings" 1                                                                                                                                                                          |
| 15-6      | The allowlist, and the invite exemption                                                                                                                                                                                                                                                        | Passed                                                                                                                                                                                                                            |
| 15-7      | A replaced container keeps `serverInfo.appKey`                                                                                                                                                                                                                                                 | Passed                                                                                                                                                                                                                            |
| 15-8      | Restore from backup with the identity files: a Connect's 25 newer tickets (at least 50 operations) apply after it reconnects, and the index is rebuilt                                                                                                                                         | Passed                                                                                                                                                                                                                            |
| 15-8      | The same restore under a new keypair: no numbers until the owner confirms                                                                                                                                                                                                                      | **Failed**: the new ticket never reached the owner's index within 120 s after the reconnect. Cause not found. See "Findings" 3                                                                                                    |
| 15-11     | `ready-not-200`, including delivery to the destination; `processor-errored`; `processor-behind`; `dead-letter-old`; `github-repository-error`; `github-reconnect-needed`; `agent-denied-rate`; `credential-expires-14d` and `-3d`; `bot-key-mismatch`; `device-below-minimum`; `database-size` | Passed (11 tests). All but `ready-not-200` by writing the state the signal reads and removing it                                                                                                                                  |
| 14-22     | A signer over the per-minute limit raises `sync-volume-minute`, and `sync-volume-day`                                                                                                                                                                                                          | Passed **with lowered limits** (100 a minute, 125 a day, 150 operations sent). 601 operations were not sent: one job of 601 aborts a client peer's in-memory PGlite, and 601 in batches take longer than a minute on this machine |
| 15-12     | Move a workspace                                                                                                                                                                                                                                                                               | Not written: it needs `moveWorkspace` (L7b)                                                                                                                                                                                       |
| 15-11     | `index-query-p95`: 10 minutes over budget fire it; 10 at the budget, or 9 over, do not                                                                                                                                                                                                         | Not rehearsed on the full stack. The rule ran against `postgres:16` with `check.sh` and the test's statements (fires at 101 ms for 10 minutes, not at 100 ms or for 9; the held rows come back)                                   |

## Findings

1. **A hosted Switchboard starts without the variables 15 calls required.**
   Without `PH_REACTOR_DATABASE_URL` and `DATABASE_URL` it keeps its documents
   in a PGlite folder inside the container, so replacing the container loses
   them. Without `TICKET_LANDIA_ALLOWED_ORIGINS`, `origin-check.js` returns no
   list and checks nothing, where 15 step 6 says the start fails. A hosted
   start guard (a plugin in `hosts/switchboard`, active unless the shape is
   desktop or dev) would close 15-1. Only the five `PH_ATTACHMENT_S3_*`
   variables are enforced, by the platform.
2. **Caddy's own root certificate can't be read by the image's user** when it
   is mounted from the `caddy-data` volume (`Permission denied`), so
   `NODE_EXTRA_CA_CERTS=/caddy/...` in the old `.env.example` never worked. The
   certificate is copied out and mounted (`CADDY_ROOT_CERT`). A deployment
   with a public domain needs none of this.
3. **Rotating the bot's key.** The new key must belong to the bot's wallet:
   every roster's policy names the bot by address, and only that address may
   execute on a roster, so an owner can't add a new bot address to the bots
   roster (`Authorization denied ... may not execute ADD_MEMBER`). With the same
   wallet, `SET_SWITCHBOARD` alone is the owner's step. Connect has no "Confirm
   new key" banner yet (15 "A lost or changed key" step 2), so the drill
   dispatches it by hand. The drill's second half then fails for a reason not
   found.
4. **No per-signer sync counter exists** (14 §10, 14-22). `check.sh` counts
   `Operation` rows per signer address across the Switchboard, not per
   workspace. `agent_calls` logs only successful calls, so the denied rate
   comes from `Operation.deniedReason`.
5. **MinIO's images are gone from Docker Hub** (`minio/minio` and `minio/mc`
   answer "pull access denied"), so the `s3` profile runs `adobe/s3mock`. It
   accepts any key and keeps nothing: for tests only.
6. `deploy/.env.example` set `BASE_PATH=/`, which the environment table says
   to leave unset. Removed.
