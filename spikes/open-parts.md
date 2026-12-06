# Spike parts still open

Each row is a part of a spike that has a recorded result but hasn't run in full. The test for [16](../docs/specs/16-testing-and-verification.md#acceptance-criteria) AC 16-6 (`scripts/criteria/spike-records.test.ts`) reads this table. It fails when a spike's README no longer contains the text in "README names", and when a README says a part is still open but has no row here. Delete a row when the part closes, in the same change that records its result.

The rows that name the wallet checklist don't gate a milestone. The product owner decided on 2026-12-02 that there is no dedicated wallet sitting: wallets and sign-in are Renown's part, and any wallet that Renown accepts works. Each of those rows closes the first time its step happens in normal use against the real Renown and someone records what they saw. Until then the specs build on the results from the Renown double and the installed source.

| Spike | Open part                                                                                | README names                      | Closes when                                                                  |
| ----- | ---------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| Q8    | The run: the three credential lifetimes and a 90-day agent delegation on the real Renown | the run is open                   | Steps 1, 2 and 4 of the [wallet checklist](wallet-checklist.md) are recorded |
| Q23   | The offline restart against the real Renown                                              | step 3 of the [wallet checklist]  | Step 3 of the wallet checklist is recorded                                   |
| Q26   | The desktop Switchboard's key delegated through the real Renown                          | step 4b of the [wallet checklist] | Step 4b of the wallet checklist is recorded                                  |
| Q33   | Redirect sign-in and claim on the real Renown                                            | step 1 of the [wallet checklist]  | Step 1 of the wallet checklist is recorded                                   |
| Q37   | What the real Renown answers for an expired credential                                   | step 1d of the [wallet checklist] | Step 1d of the wallet checklist is recorded, a week after step 1             |

## Spikes of chunk 6 that have no result

The table above holds only spikes that AC 16-6 requires. Two spikes of M8 never ran, so they have no result to hold a row for. Each README says why and how to run it.

- [Q22](q22/README.md): several owners in one browser Connect. Not run on 2026-12-06. Needs a second hosted Switchboard in the topology compose and a Connect build behind Caddy.
- [Q25](q25/README.md): the 10,000-ticket first sync into a fresh browser. Not run on 2026-12-06. Needs the topology layer on a quiet machine.

Recorded results of chunk 6: [S1](s1-replica-plugin/README.md) passed, [Q36](q36/README.md) passed and [Q35](q35/README.md) failed, with its fallback built.
