# Q25: the first sync of a 10,000-issue workspace in a browser

## Three-host verification on Powerhouse 6.3.0-dev.20

On 28 December 2026 both browser clients passed the 60-second first-list and 500 MB origin storage checks on a shared 50 Mbit/s connection. This run used the candidate archive, a local PostgreSQL 18 owner and two fresh Chromium profiles. Each verified all 10,000 issues across eight projects. Other tests ran on the same machine.

| Browser | First authorized list | First selected issue editable | All issues verified | Offline reopen | Larger origin sample |
| --- | ---: | ---: | ---: | ---: | ---: |
| Installed Connect app | 0.16 s | 13.81 s | 56 min 24 s | 33.74 s | 471.2 MB |
| Standalone | 0.23 s | 8.28 s | 56 min 57 s | 26.70 s | 440.5 MB |

An earlier build with the same browser storage implementation took 93 min 20 s in Connect and 92 min 57 s in standalone. Its larger origin samples were 481.8 MB and 440.6 MB. The largest Connect sample across both runs was only 18.2 MB below the limit. These timings depend on machine load and sync order. A first list can appear long before full offline coverage. Wait for the local documents before disconnecting. The [verification record](../../operations/three-hosts-verification.md#browser-storage) includes the smaller fixtures, offline writes and memory readings. Retain the data and investigate any future budget miss before release.

The [scale fixture](../../../tests/connect/scale.test.ts) takes a real release archive and a fresh profile per surface. It seeds signed operations, verifies the owner's document IDs and project counters and limits owner HTTP responses to 50 Mbit/s including worker traffic. At the two reference sizes, both clients share that limit. A first page from the authorized index is read-only until the relevant documents arrive. The test checks each title, status, project, ID and assigned number against the owner before closing the browser. It then starts offline, filters for another issue and opens it by title.

A readable listing can hide a slow first write. With the browser still offline, Connect creates an issue and standalone changes an issue title. Both browsers verify the change, the issue's sole parent drive and the action ID. Each closes and starts offline a second time to check that the same pending change survived. The write timing ends before this second restart.

The storage budget covers the entire origin, including IndexedDB, worker and cached application files. Use the larger reading before and after the offline restart. Chromium also reports the page's JavaScript heap, the Reactor worker's JavaScript heap and the worker's backing storage for buffers and external strings. These samples do not establish peak process memory. A read-only count of PostgreSQL recovery log segments helps explain storage growth. Follow the [operator guide](../../operations/three-hosts.md#produce-and-qualify-a-release) to reproduce the run.

## Earlier investigation

**Not run in chunk 6.** Powerhouse 6.3.0-dev.17, 2026-12-06 (lane L9).

### Question

[13](../../specs/13-open-questions.md) Q25: how long does a fresh browser profile on a 50 Mbit/s link take to show the first issue list of a workspace that holds 10,000 issues, and how much storage does it use? The earlier fallback proposed building the hosted Connect with the `remote` client for hosted workspaces, so the browser reads the owner's index and syncs nothing. The number from this machine is a local figure, not a measurement of a 50 Mbit link ([06-29](../../specs/06-views-and-navigation.md) is the manual check).

### Why it did not run

- **It takes both Docker slots**, and this lane held `slot1` from the first image build to the end of the staging rehearsal. `slot2` was free, but the run is meant for a quiet machine: another lane's stack was using 150% CPU in Postgres while the rehearsal ran, which would make the number meaningless.
- **It needs the hosted Connect image and a seeded owner.** The images took 95 minutes to build on this loaded machine, and the rehearsal stack (`deploy/rehearsal`) was in use for the staging suite. Seeding 10,000 issues through `pnpm seed --issues 10000 --projects 8` against a Postgres-backed owner is a further long run, and the throttled Chromium run has to be repeated to be believed.
- **Nothing was faked.** No number is recorded.
