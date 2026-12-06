# Rehearsing the reference deployment

`deploy/compose.yaml` is the reference deployment of
[15](../../docs/specs/15-deployment-and-operations.md#run-your-own-home).
`tests/staging/` holds the `[staging]` criteria of 15 and 14 (15-1, 15-6, 15-7,
15-8, 15-11, 15-12, 14-22). They run against `TICKET_LANDIA_STAGING_URL`, a
deployment someone set up by "Run your own home".

This folder is the stand-in until that exists. `deploy/rehearsal/compose.yaml`
layers three changes over the reference compose file: Caddy signs with its own
CA and answers to `home.rehearsal.test`, `app.rehearsal.test` and
`s3.rehearsal.test` on this machine's port 443; MinIO is the bucket; and the
containers reach the Renown double that the test process runs on the host.
`run.sh` runs the suite against it. **A pass here is a rehearsal.** It proves
the compose file, the scripts and the tests against a local stack. It doesn't
prove a real domain with Let's Encrypt, a managed Postgres, a real bucket with
CORS, the real Renown, or an alert destination, and the staging criteria stay
open until those exist (B2-B5).

```sh
# once: the two images (a first build takes 10-90 minutes on a loaded machine)
printf 'POSTGRES_PASSWORD=x\nHOME_DOMAIN=home.rehearsal.test\nAPP_DOMAIN=app.rehearsal.test\nPUBLIC_URL=https://home.rehearsal.test\n' > deploy/.env
docker compose -p tl6-l9 --env-file deploy/.env -f deploy/compose.yaml -f deploy/rehearsal/compose.yaml build switchboard connect

deploy/rehearsal/run.sh            # the whole suite
deploy/rehearsal/run.sh --down     # the stack and its volumes
```

## Against a real deployment

A staging run reads, from the environment of the process that runs
`pnpm test:staging`:

| Variable | What |
|---|---|
| `TICKET_LANDIA_STAGING_URL` | The Switchboard's public origin. Without it every staging test of this folder skips. |
| `TICKET_LANDIA_STAGING_TOKEN_OPERATOR`, `_ALLOWED`, `_OTHER` | Fresh Renown bearer tokens of an address in `ADMINS`, an address in `TICKET_LANDIA_ALLOWED_ACCOUNTS`, and one that is in neither. |
| `TICKET_LANDIA_STAGING_COMPOSE` | The operator's `docker compose` command, e.g. `ssh host docker compose -p home --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile restore --profile monitoring`. Tests that restart a container, run a backup or provoke an alert need it, and skip without it. |

The restore drill and the 601-operations alert sign as a test account, which
needs a Renown credential for a test key: the double issues one in a rehearsal,
and a real run gets it with B7.
