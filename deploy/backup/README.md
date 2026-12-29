# Hosted backup and recovery

Run these commands from the repository root with the same Compose project, environment and image versions as the deployment. Use a disposable copy for rehearsal. A restore changes **both** hosted databases for **every organization on the server**. Keep all desktop and browser copies, including their pending edits.

## Before starting

- Save `deploy/.env` separately under access control. Preserve `ISSUEYARD_TOKEN_KEY`, the privacy secret, external service configuration, public URLs and the expected bot app key. The archive contains the bot's private key and credential. Restrict access to the volume and encrypt independent off-host copies. Checksums detect corruption. Only restore from a trusted source.
- Use a dedicated attachment prefix. Give backup access to list and read every object and restore access to add missing objects. Filesystem installations must mount the same `/data` as Switchboard.
- Allow space for two temporary databases, the previous database pair during recovery, and one full copy of the attachment bytes. Snapshots on the same volume share the bytes of an attachment, so each later one adds only new attachments. An independent copy needs the full size. The Postgres user must be able to create databases and rename the application databases. Use matching PostgreSQL majors.
- Schedule a quiet window. For consistency, backup holds writes on the application tables while it takes both dumps, lists the attachments and copies any that arrived since it started. It copies the others before the pause. Reads can continue. Avoid schema migrations during the snapshot. Measure this pause with the site's own data before enabling periodic backups.

## Make a verified snapshot

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml build backup
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup run --rm -e BACKUP_ONCE=1 backup
```

A successful run prints a UTC identifier such as `20261227T020500123Z`. Copy that entire directory from the `backup-data` volume to independent storage and record the identifier, manifest checksum and deployed versions. A local Docker volume alone does not survive loss of the host.

The job reads the bot keypair and credential, compares the app key to `ISSUEYARD_HOME_APP_KEY` when configured, and inventories the attachment store before and after copying. It restores the dumps into temporary databases, checks table inventories, row counts and fingerprints, and checks the size and SHA-256 of the attachment bytes including references marked available. Only then is a completed directory published. Ignore `.partial` directories. The next backup removes them, and the temporary databases of a run that was stopped. Preserve legacy snapshots and the matching old restore utility separately. A legacy dump has no verified attachment inventory and cannot be selected by this tool.

For periodic backups run the backup service with the `backup` profile. The default interval is 3,600 seconds after success. Failures retain the last good set and retry after a minute. The default retention is 30 days and at least two completed sets are kept. Check the age of the latest successful snapshot and the service logs. Rehearse recovery on a separate system.

## Restore an entire owner

1. Stop client access, uploads and scheduled jobs. Save a separate copy of current data, identity and environment first. Confirm the snapshot, server identity and intended recovery point. A snapshot can only include changes the owner had received at that point.
2. Keep PostgreSQL and the attachment store running. Stop the scheduled backup, the monitor, Switchboard and any other clients connected to either application database. A restore refuses to start while one is connected. Keep the TLS proxy running if it serves the attachment store.
3. Run the following with the selected identifier in place of `latest` when rolling back to a specific point.

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile monitoring stop backup monitor switchboard
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile restore run --rm restore latest
```

Recovery verifies the complete set in temporary databases first. It fills missing objects without overwriting newer bytes, preserves the previous identity under `/data/reactor_before_…`, and renames both databases in a single transaction. Save the previous database names printed by the job. They remain in Postgres. Startup refuses to run while `/data/.issueyard-restore` exists. If interrupted, keep Switchboard stopped and rerun the same command with the same set available. The journal uses database IDs to resume. Never delete the marker or either database to bypass the check.

4. Start the owner in isolation. Verify `/ready`, its public app key, the account directory, every expected drive, role and restricted project. Check representative issue histories, numbering, downloads and processor errors. If verification fails keep the clients offline and retain the previous databases, keys and original deployment for recovery.
5. Reconnect one preserved replica first. Allow later signed operations to catch up. Compare IDs, authors, history, attachments and numbers against the pre-recovery inventory before opening the other clients. Reconcile post-snapshot private service state separately. Clients cannot reconstruct missing private server records, external deliveries or missing attachment bytes. Resume scheduled backups after verifying the result.

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d switchboard
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile monitoring up -d backup monitor
```

## Bot key loss

Use the normal restore when its archived bot identity is usable. The exceptional `restore <stamp> --without-identity` path keeps a valid replacement identity already installed in the Switchboard volume. Verify the replacement and the expected owner account independently. A pin to a lost key intentionally blocks a different identity. Reconcile pins explicitly during rotation. Follow the [lost key rehearsal](../rehearsal/README.md) and authorize the new key for each workspace with the existing owner's signed handover. Confirm allocation resumes once per issue, refresh client approvals and check grants before reopening access. Never create replacement organizations as a recovery step.
