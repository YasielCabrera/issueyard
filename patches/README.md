# Powerhouse patches

Issueyard runs on the stable Powerhouse `6.3.18` release. pnpm applies these two patches through `patchedDependencies` in [pnpm-workspace.yaml](../pnpm-workspace.yaml). Everything else is stock.

A patch stays only if the app loses data, exposes data or stops without it. Report every other gap to Powerhouse instead. After an upgrade, remove each patch in turn and run the test in the last column. Drop the patch when that test passes without it.

| Package         | What goes wrong without the patch                                                                                                                              | Test                                                                                                             | Issue  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| `reactor-api`   | A new member's copy misses issues when a response is lost or the page reloads during the first sync, because the client confirms operations it never received. | [first-sync](../tests/sync/first-sync.test.ts)                                                                   | PH-364 |
| `reactor-api`   | A new issue stays blank on a member's device when its grants arrive in two pages, or before the member groups they name.                                       | [first-sync](../tests/sync/first-sync.test.ts), [poll-page](../tests/sync/poll-page.test.ts)                     | PH-375 |
| `reactor-api`   | A first sync of more than 10,000 operations, about 650 issues, stops until someone edits. That edit can then break the issue it changes on the new device.     | [first-sync](../tests/sync/first-sync.test.ts), [workspace-isolation](../tests/sync/workspace-isolation.test.ts) | PH-376 |
| `reactor-api`   | Documents don't inherit their drive's protection. In trusted-team mode, anyone signed in can read them and their attachments.                                  | [trusted-team-roles](../tests/api/trusted-team-roles.test.ts)                                                    | PH-52  |
| `builder-tools` | A second Connect tab never opens. The build loads the Reactor worker twice, and the second copy waits for a lock that the first one holds.                     | [standalone](../tests/connect/standalone.test.ts)                                                                | PH-365 |

## Gaps we no longer patch

Issue numbers refer to the Powerhouse project in Issueyard. None of these stops the app or loses synced data on its own.

| Gap                                                                                                                                                                                                               | Issue  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Edits made offline before the first acknowledgement aren't sent after a restart. `ui/lib/browser-drive.ts` works around it.                                                                                       | PH-366 |
| A connection that fails at startup stays off. `ui/lib/browser-drive.ts` works around it.                                                                                                                          | PH-337 |
| A drive that a member adds appears after a reload.                                                                                                                                                                | PH-367 |
| An offline reload fails on an address reached only inside Connect.                                                                                                                                                | PH-368 |
| Two drives with the same slug share one address.                                                                                                                                                                  | PH-369 |
| Accounts in one browser profile share a store.                                                                                                                                                                    | PH-370 |
| Work continues after shutdown.                                                                                                                                                                                    | PH-371 |
| A processor waits for the whole queue when it submits a job.                                                                                                                                                      | PH-372 |
| A stored connection that can't be built at startup is deleted.                                                                                                                                                    | PH-373 |
| A client waits 2 seconds between pages of a first sync.                                                                                                                                                           | PH-374 |
| The attachment index stops at a model that uses `equals`.                                                                                                                                                         | PH-325 |
| On desktop, the second of two quick edits to a document can stay off the screen until the next edit: the router drops an event whose revisions match the one before it. `ui/lib/late-changes.ts` works around it. | PH-377 |
| The readable-documents model doesn't start.                                                                                                                                                                       | PH-47  |

## Where the patches apply

- **Our hosts:** the cloud image, the desktop app and the standalone Connect build get both patches from the workspace. The desktop installer runs npm in its own folder, so [build-desktop.mjs](../scripts/build-desktop.mjs) passes the patched `reactor-api` to it and checks the result.
- **Another Connect:** it needs no patch to install Issueyard. A second tab of that Connect stays blocked until Powerhouse fixes the worker build.
- **Another Switchboard that runs the packaged server:** apply the `reactor-api` patch there before you admit members.

## Change a patch

Edit the package with `pnpm patch @powerhousedao/reactor-api@6.3.18`, then run `pnpm patch-commit` with the folder it prints.
