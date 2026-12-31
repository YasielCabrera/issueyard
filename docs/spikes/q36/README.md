# Q36: cutting a device off at once

**Result on 6.3.0-dev.17: passes.** With a device key in the refused set of `agent-revocation.js`, the hosted owner answers the device's bearer token with 401 on the next request (20 ms after the key was added), and the device's next push and pull stop. `invalidateCredential` alone does not refuse the key while Renown still holds its delegation. Run on 2026-12-05.

## Question

[13](../../specs/13-open-questions.md) Q36: put a device key in the refused set, sync from a replica that uses that key's bearer token, and see whether the next push and pull are refused at once. Also record what `invalidateCredential(address, chainId, key)` does alone. The fallback if it failed is [04](../../specs/04-identity-and-access.md) "Devices" step 5: revoke the Renown delegation, and the dialog states the interval.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q36), where they still live.

```sh
node --import ./tests/harness/register-native-ts.mjs spikes/q36/run.ts
```

It takes about five minutes, prints a JSON report, writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q36/last-run.json) and exits non-zero when a check fails.

## Setup

- **The owner**: the project's tracker harness (a hosted Switchboard with the project's package, the settings of 14 §3, signed in as its bot), started with `agent-revocation.js` as its plugin, as the hosted host loads it.
- **The device**: the desktop Switchboard of [S1](../s1-replica-plugin/README.md), whose reactor `replica-reactor.js` builds. Its key is delegated to Alice's address. It replicates the owner's workspace drive.
- **The refused set** is `revokedAgentKeys()`, the set the plugin reads. The owner and the device run in one process, so the set is shared, but only the owner runs the plugin.
- [`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q36/subgraph.ts) adds `q36Invalidate`, which calls `subgraph.credentials.invalidateCredential`, as `revokeAgent` does.

## Observed

| Check                                                                               | Result                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Control: the device pushes a rename to the owner and pulls the owner's              | Both arrive (4.1 s and 2.6 s); the owner answers the device's token with 200                                                                    |
| The key joins the refused set                                                       | The owner answers the same token with 401 after 20 ms                                                                                           |
| Push and pull after that, waited 15 s                                               | The owner keeps its title; the device keeps its title. The device's channel logs `GqlChannel poll error (1, unrecoverable): … 401 Unauthorized` |
| `invalidateCredential` alone, key not in the set, Renown still holds the delegation | Answers `true`; the key is still admitted (200)                                                                                                 |
| Renown forgets the delegation, before `invalidateCredential`                        | Still 200 (the owner's cached credential)                                                                                                       |
| Renown forgets the delegation, after `invalidateCredential`                         | 401                                                                                                                                             |
| The key leaves the set again                                                        | The device did not sync again within 45 s: the channel treats the 401 as unrecoverable                                                          |

## Decision

The mechanism of [10](../../specs/10-agent-api.md) "Expiry and revocation" holds for a device key: one set, filled by `revokeDevice`, refused on every path including sync, effective on the next request. `invalidateCredential` is not enough alone while Renown holds the delegation; it only makes a revoked Renown delegation take effect before the cache expires. The dialog of 04 "Devices" needs no interval text. A device whose key was refused doesn't resume by itself when the key leaves the set; revocation is final, so this needs nothing.
