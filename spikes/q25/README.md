# Q25: the first sync of a 10,000-ticket workspace in a browser

**Not run in chunk 6.** Powerhouse 6.3.0-dev.17, 2026-12-06 (lane L9).

## Question

[13](../../docs/specs/13-open-questions.md) Q25: how long does a fresh browser profile on a 50 Mbit/s link take to show the first ticket list of a workspace that holds 10,000 tickets, and how much storage does it use? The fallback in 13 is to build the hosted Connect with the `remote` client for hosted workspaces, so the browser reads the owner's index and syncs nothing. The number from this machine is a local figure, not a measurement of a 50 Mbit link ([06-29](../../docs/specs/06-views-and-navigation.md) is the manual check).

## Why it did not run

- **It takes both Docker slots**, and this lane held `slot1` from the first image build to the end of the staging rehearsal. `slot2` was free, but the run is meant for a quiet machine: another lane's stack was using 150% CPU in Postgres while the rehearsal ran, which would make the number meaningless.
- **It needs the hosted Connect image and a seeded owner.** The images took 95 minutes to build on this loaded machine, and the rehearsal stack (`deploy/rehearsal`) was in use for the staging suite. Seeding 10,000 tickets through `pnpm seed --tickets 10000 --projects 8` against a Postgres-backed owner is a further long run, and the throttled Chromium run has to be repeated to be believed.
- **Nothing was faked.** No number is recorded.

## How to run it next

1. Take both slots. Start the rehearsal stack (`deploy/rehearsal/run.sh tests/staging/deployment.staging.test.ts` leaves it running) or the topology compose.
2. `pnpm seed --tickets 10000 --projects 8` against the owner as the workspace's owner.
3. A Playwright script with a fresh persistent context, `Network.emulateNetworkConditions` through CDP at 50 Mbit/s down (`downloadThroughput: 6_250_000`), that signs in, opens the workspace and records the time to the first rendered ticket row and `navigator.storage.estimate()`.
4. Record both numbers here with the version and the date. If the time to first list exceeds the budget of [06](../../docs/specs/06-views-and-navigation.md#performance-budgets), apply the fallback.
