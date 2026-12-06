# Rehearsing the reference deployment

`deploy/compose.yaml` is the reference deployment of
[15](../../docs/specs/15-deployment-and-operations.md#run-your-own-home).
`tests/staging/` holds the `[staging]` criteria of 15 and 14 (15-1, 15-6, 15-7,
15-8, 15-11, 15-12, 14-22). They run against `TICKET_LANDIA_STAGING_URL`, a
deployment someone set up by "Run your own home".

This folder is the stand-in until that exists. `deploy/rehearsal/compose.yaml`
layers three changes over the reference compose file: Caddy signs with its own
CA and answers to `home.rehearsal.test`, `app.rehearsal.test` and
`s3.rehearsal.test` on this machine's port 443; S3Mock (adobe/s3mock, because MinIO's images left Docker Hub) is the bucket; and the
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

| Variable                                                     | What                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TICKET_LANDIA_STAGING_URL`                                  | The Switchboard's public origin. Without it every staging test of this folder skips.                                                                                                                                                                                                  |
| `TICKET_LANDIA_STAGING_TOKEN_OPERATOR`, `_ALLOWED`, `_OTHER` | Fresh Renown bearer tokens of an address in `ADMINS`, an address in `TICKET_LANDIA_ALLOWED_ACCOUNTS`, and one that is in neither.                                                                                                                                                     |
| `TICKET_LANDIA_STAGING_COMPOSE`                              | The operator's `docker compose` command, e.g. `ssh host docker compose -p home --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile restore --profile monitoring`. Tests that restart a container, run a backup or provoke an alert need it, and skip without it. |

The restore drill and the 601-operations alert sign as a test account, which
needs a Renown credential for a test key: the double issues one in a rehearsal,
and a real run gets it with B7.

## The commands this stand-in verified

For the "Run your own home" steps of 15, from the repository root. Every
command below ran against the stand-in, except the bot sign-in, which ran with
a stub browser that approves the CLI's key on the Renown double (a person does
the same on the real console page).

```sh
cp deploy/.env.example deploy/.env           # fill in every blank; deploy/env-example.test.ts keeps the file in step with 15
docker compose --env-file deploy/.env -f deploy/compose.yaml build switchboard connect
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d postgres caddy
# bot sign-in on a workstation (`ph login --renown-url <the fleet's Renown>`), then into the volume:
docker run --rm -v ticket-landia_switchboard-data:/data -v "$PWD/.ph:/src:ro" alpine sh -c \
  'mkdir -p /data/.ph && cp /src/.keypair.json /src/.renown.json /data/.ph/ && chown -R 1000:1000 /data/.ph && chmod 600 /data/.ph/.keypair.json /data/.ph/.renown.json'
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile monitoring up -d
curl -sf https://home.<domain>/ready
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup run --rm -e BACKUP_ONCE=1 backup
docker compose --env-file deploy/.env -f deploy/compose.yaml stop switchboard
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile restore run --rm restore latest
docker compose --env-file deploy/.env -f deploy/compose.yaml start switchboard
```
