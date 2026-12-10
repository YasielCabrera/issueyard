# Two-reactor harness

`startTwoReactors()` joins a Switchboard (the owner) and one or more client peers with the `gql` channel. A client peer is a reactor built the way Connect builds its own (`createBrowserReactor` in `@powerhousedao/connect`): the `CONNECT` channel scheme, the user's signer, and under `authEnforcement` a Renown trust policy pointed at the double. Each peer's store is an in-memory PGlite through the builder's default storage, which gives it the builder's default job timeout of 30 s. Connect stores through `withGroupCommitPGlite`, which raises its job timeout to 270 s ([Q17 re-run](../../../docs/spikes/q17/README.md#re-run-of-fixture-4-on-a-quiet-machine)); pass `configureReactor` to build a peer that way.

```ts
const pair = await startTwoReactors({
  renown,
  user: await renown.identity("alice"),
  documentModels: [Spike],
  switchboard: { package: { documentModels: MODEL } },
});
pair.peer.link.online = false;
/* edit on both sides */ pair.peer.link.online = true;
await pair.settle([documentId]);
const seen = await pair.observe(documentId); // seen.switchboard, seen.peer
```

## Transport

The installed packages offer no in-memory transport for the `gql` channel, so the harness uses the closest thing: the real `gql` channel against the Switchboard's GraphQL endpoint over loopback HTTP, with its `fetchFn` parameter (meant for tests) wired to `peer.link`. While `link.online` is `false`, every request fails as a dropped connection does (`TypeError: fetch failed`). Pull is manual (`PollBehavior.Manual`); `settle()` triggers it.

## API

| Member                            | Does                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `peer`, `peers`                   | The first client peer, and every peer.                                                                                                                                   |
| `addPeer(name, identity)`         | Starts another client peer: a second member, a second device, or a forged signer.                                                                                        |
| `peer.attachDrive(driveId)`       | Adds a `gql` remote for the drive, as Connect's `addRemoteDrive` does.                                                                                                   |
| `peer.client`, `peer.syncManager` | The peer's reactor client and sync manager (with the admin and inspector methods).                                                                                       |
| `peer.eventBus`                   | The peer's reactor event bus, for job timings (`JobExecutorEventTypes`).                                                                                                 |
| `configureReactor` option         | Changes each client peer's `ReactorBuilder` after the harness set it up, e.g. `withGroupCommitPGlite` or `withKeyframes`.                                                |
| `settle(documentIds)`             | Pulls on online peers and waits until revisions and statuses stop changing and no mailbox between online peers holds work. Offline peers are left out.                   |
| `observe(documentId)`             | Per side (`switchboard`, then each peer by name): revision, state, every operation (index, `skip`, type, input, error, timestamp, signer), dead letters and sync status. |
| `stop()`                          | Stops every peer and the Switchboard.                                                                                                                                    |

`settle` waits on conditions, polling every 100 ms; no test waits for a fixed time. The outbox flushes 500 ms after an operation is added (`BufferedMailbox`), so settle can take a second or two.
