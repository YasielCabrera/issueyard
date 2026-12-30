# Q18: do reducers, processors and Connect's history see a verified signer?

**Result on 6.3.0-dev.17: partial.** All three observers see the verified address and app key of a user-signed and a bot-signed operation. Connect's history doesn't give the resulting state, so it can't give the previous value of a changed field. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q18, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): a reducer, a processor and a Connect page each print what they see of one user-signed and one bot-signed operation: the signer's address and app key, and for Connect's history the resulting state. Passes when all three see the verified address and app key, and the history gives the previous value of a changed field.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18), where they still live.

```sh
pnpm spike:q18
```

It takes about a minute, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/last-run.json). Addresses are stable; app keys are fresh on every run.

## Setup

- The throwaway model ([`model/`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/model)): a counter, items with ids, a text field with a revision id, and the bot-only `BOT_STAMP`. Every reducer appends what it saw of `action.context.signer` to `state.seen` (address, network, chain, app key, app name). `BOT_STAMP` compares the signer's address with `state.botAddress` and throws `NotBot` otherwise.
- An in-process Switchboard with PGlite, the four enforcement flags on, its Renown lookups pointed at the [Renown double](../../../tests/harness/renown/), signed in as the wallet `q18-bot`. It loads the model and [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/processor.ts) as a package.
- Alice's Connect: a client peer built as Connect builds its reactor, signing with Alice's wallet address and a fresh app key, synced to the Switchboard through the `gql` channel.
- Operations: Alice sets the bot address and the text `first`. The Switchboard (the bot) runs `BOT_STAMP`. Alice sets the text `second`, then tries `BOT_STAMP` herself.
- The processor records `operation.action.context.signer` and `context.resultingState` for each operation (`replayState: "exact"`).
- The Connect page: `ph run connect dev`'s own runner started on a host defined in [`connect/observe.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/connect/observe.ts), with this folder's [`connect/`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/connect) as its project, so it loads only the throwaway model. `connect.renown.url` points at the double and the Switchboard's drive is a default drive. The page at [`connect/routes/q18.$documentId.js`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/connect/routes/q18.$documentId.js) prints every field `useDocumentOperations` returns and renders Connect's own `RevisionHistory`. Headless Chromium (playwright-core) reads both.
- Control: Mallory's app key signs an operation that claims Alice's address. No credential binds that key to that address.

## Observed

|                                                    | User operation (Alice, `SET_TEXT`)                                                                                                          | Bot operation (`BOT_STAMP`)                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Reducer, on the Switchboard and on Alice's Connect | `action.context.signer.user.address` = Alice's address; `app.key` = her key; `app.name` `issueyard-user`; `chainId` 1, `networkId` `eip155` | The bot's address (EIP-55 case, as `ph login` stores it) and the Switchboard's key; `app.name` `switchboard` |
| Processor                                          | Same address and key, one signature, `resultingState` with the text after the operation                                                     | Same for the bot                                                                                             |
| Connect page (`useDocumentOperations`)             | `action.context.signer` with address, app key and the signature tuple                                                                       | Same for the bot                                                                                             |
| Connect's `RevisionHistory` view                   | `SET_TEXT 0xebe83...0990e`, "1/1 signature verified", "No errors"                                                                           | `BOT_STAMP 0xf6cCD...2fAd8`, "1/1 signature verified"                                                        |

- The fields of a Connect history operation are `action`, `error`, `hash`, `id`, `index`, `skip` and `timestampUtcMs`. No field holds the state; `hash` is a hash of it. The view shows the type, a shortened address, the signature check, the time and the error. It shows no app key and no value.
- Alice's `BOT_STAMP` is stored with `NotBot`: "0xebe8…990e is not the bot.", so a bot-only rule in a reducer works.
- Connect itself fetched credentials from the double (lookups with a browser user agent), so its check used `connect.renown.url`.
- The forged operation: the Switchboard refused it on load, logging `Signature refused … code SIGNER_UNAUTHORIZED, path load, enforced true` (visible with `ISSUEYARD_SWITCHBOARD_LOG_LEVEL=warn`). It isn't stored there. Mallory's own reactor stored it without an error, and both sides then report `SYNCED` with no dead letter: the refusal is silent and the two copies diverge.

## Decision

- **Signer in reducers: passes.** Reducers copy author fields from `action.context.signer` and compare it for author-only rules, as [02](../../specs/02-architecture.md#rules-every-reducer-follows) assumes. No `actor` inputs; the fallback of [05 "If reducers can't read the signer"](../../specs/05-issues.md#if-reducers-cant-read-the-signer) is not taken.
- **Previous value in Connect's history: fails.** [05 "Activity timeline"](../../specs/05-issues.md#activity-timeline) is rewritten to its fallback: the `activity` index rows are the source, with a local overlay of the viewer's own operations. Processors do get `resultingState`, so the index can store previous values.
- The release-shape decision for Q18 in [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships) is the product owner's.

## Notes for the next spikes

- A Connect started from a project folder other than the repository root finds no reactor worker bundle (`the installed @powerhousedao/connect ships no dist/reactor.worker.js`), so the spike host runs Connect's reactor `in-process` on the page.
- The Connect page's route is plain JavaScript: the route tree imports routes by their `.js` name, and the root `tsc` doesn't check the spike's Connect project.
