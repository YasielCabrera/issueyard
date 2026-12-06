# Q35: attachment bytes on a replica

**Result on 6.3.0-dev.17: fails.** An attachment attached on a desktop that only replicates the workspace is stored by that desktop's own attachment service, not by the owner. Run on 2026-12-06.

## Question

[13](../../docs/specs/13-open-questions.md) Q35, [02 "Attachments"](../../docs/specs/02-architecture.md). A desktop Connect attaches only its local Switchboard, which for a replicated workspace is not the owner. Passes when an upload for a replicated document reaches the owner, so another device can open the file.

## Run it

```sh
COMPOSE_PROJECT_NAME=tl-topology tests/topology/run.sh tests/topology/replica-attachments.test.ts
```

The test asserts nothing: it prints one `Q35 RESULT` line and only runs when asked for by its file name.

## Observed

Desktop A replicates a hosted workspace. Desktop A's Connect records `ADD_ATTACHMENT` on a ticket, and the file is reserved and uploaded to desktop A's `/attachments` routes as the account. Ten seconds later each Switchboard is asked for the file with the ticket's id.

| Switchboard         | Answer to `GET /attachments/<hash>?documentId=<ticket>` |
| ------------------- | ------------------------------------------------------- |
| desktop A (replica) | 200                                                     |
| hosted owner        | 404                                                     |
| desktop B (replica) | 404                                                     |

Reserve and upload on the replica answered 201 and 200.

## Consequence

The fallback of [02](../../docs/specs/02-architecture.md) applies and isn't built: the replica's attachment routes proxy to the owner (upload and download), and attaching is disabled while the owner is unreachable. Until then, a file attached on a replica opens only on that desktop.
