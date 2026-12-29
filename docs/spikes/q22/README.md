# Q22: several owners in one browser Connect

## Multi-owner rehearsal on 27 December 2026

The [two-owner test](../../../tests/connect/owner-selection.test.ts) passed on the compatible Powerhouse 6.3.0-dev.20 host. It used a non-admin account, two independent Switchboards, a workspace named `acme` on each and two distinct `APP-1` issues. The browser selected by drive ID and required a choice for an ambiguous old link. An offline edit survived a browser restart and reached the selected owner. The other issue history stayed intact and the account retained both memberships. A deliberately mismatched app key received no bearer credential.

Use the [operator workflow](../../operations/three-hosts.md) to run the packed editor in a separate Connect. Issueyard registers each authorized collection with Reactor after verifying the owner, drive and endpoint. This result is specific to that configuration. It does not establish compatibility with an unmodified Connect or every external package.

## Earlier investigation

**Not run in chunk 6.** Powerhouse 6.3.0-dev.17, 2026-12-06 (lane L9).

### Question

[13](../../specs/13-open-questions.md) Q22: can one hosted Connect build attach a drive from each of two hosted Switchboards with `addRemoteDrive`, take edits against each, and show both after a reload? Pass = both drives sync both ways and survive the reload. The fallback in 13 is a browser-only Connect that shows one owner at a time, with the switcher as a follow-up.

### Why it did not run

- **The machine.** The first image build of this lane (`docker compose build switchboard connect`) took 95 minutes, mostly `tsc` (24 min) and the Connect bundle (38 min) of `deploy/Dockerfile`'s build stage, with the other lanes' stacks running. The spike needs a second hosted Switchboard in the topology compose, a hosted Connect build served behind Caddy, the Renown double reachable from a Chromium page, and a Playwright script that signs in on the double's page twice. That is a day on a quiet machine and was not available after the staging work (`tests/staging`, `deploy/backup`, `deploy/monitoring`) and its rehearsal.
- **Nothing was faked.** No result is recorded and the fallback stays the planned shape for a browser-only Connect.

### Original test proposal for dev.17

1. `tests/topology/compose.yaml`: add a service `hosted-2` (a copy of `hosted`, its own `/data` volume and databases `reactor2`/`readmodel2` in `postgres-init.sql`, `PUBLIC_URL=https://home2.test`) and a Caddy site `home2.test`.
2. Serve the Connect build: `ph-cli run connect build` output through the `connect` target of `deploy/Dockerfile`, with `PH_CONNECT_CONFIG_JSON` carrying the Renown double's URL and `ISSUEYARD_HOME_URL=https://home.test`.
3. A Playwright test in the `hosted` project of `tests/e2e/playwright.config.ts` that signs in with the double's page, creates a workspace on each Switchboard through the index API, calls `addRemoteDrive` for both drive ids from the page, edits an issue in each, reloads, and expects both issues.
4. Record the run in this file with the version and the date.
