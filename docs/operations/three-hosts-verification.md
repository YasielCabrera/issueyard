# Verification of desktop, standalone and Connect

## Current candidate on Powerhouse 6.3.18

Local checks on 28 December 2026 used Powerhouse `6.3.18` with two patches instead of seven. The [patch notes](../../patches/README.md) say what each patch prevents and list the gaps that we no longer patch. The browser checks used a Connect built from the stock packages. Nothing was published.

- **Sync:** all 54 tests passed. First syncs of 9 to 80 issues completed with no repeated creation, including with lost responses and with a queue limit of 100.
- **Desktop upgrade:** generated profiles from `v1.0.12` and `v1.0.17` kept identical data after the upgrade, two restarts and a rollback.
- **Connect and standalone:** every test in `tests/connect` passed.
- **Packaging:** `scripts/build-desktop.mjs` built and signed the macOS app with the patched server. The disk image step failed on this machine, because Finder didn't answer the script in time.

The [signed browser check](../../tests/connect/scale.test.ts) used 100 issues on one local run.

| Browser | First list | Editable issue | All 100 verified | Offline reopening |
| --- | ---: | ---: | ---: | ---: |
| Connect app | 9.3 s | 9.5 s | 32.5 s | 2.4 s |
| Standalone | 1.4 s | 3.4 s | 30.6 s | 2.0 s |

A first sync is slower than on the earlier candidates, because the stock client waits 2 seconds between pages. We didn't run a sync of more than 10,000 operations, the Docker rehearsal, or the Windows and Linux installers.

## Recovery rehearsal

On 27–28 December 2026 an earlier build on Powerhouse `6.3.0-dev.20` passed all 26 checks of the [deployment rehearsal](../../deploy/rehearsal/README.md): 12 deployment checks, 12 monitoring checks and two restore drills, one with the original owner key and one with a replacement key that the organization owner confirmed. It ran behind Caddy with TLS, PostgreSQL 16, a test identity provider and S3Mock. [Q25](../spikes/q25/README.md) has the 10,000-issue browser sync on the same Powerhouse version.

## What remains a release decision

The rehearsal used a local Renown double and S3Mock. Repeat the release checks with the intended domains, browser policies, registry, real identities and object storage. Test the native installers and signed-in upgrade on each shipping operating system. A dedicated owner is the tested deployment. A shared Switchboard with unrelated tenants needs its own coexistence tests.

Linking an organization reuses its existing owner and never cuts over ownership. An existing solo desktop organization remains on that desktop. Keep [ownership transfer](../three-hosts.md#separate-ownership-transfer-milestone) separate until its end-to-end acceptance tests can prove complete transfer of histories, private rows, attachments and authority. Do not expose a loopback port to share a local profile.
