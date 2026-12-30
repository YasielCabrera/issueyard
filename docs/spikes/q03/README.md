# Q3: can one address be admitted to one drive, and does sync need WRITE?

**Result on 6.3.0-dev.17: passes on the question as asked, with two findings that change the design.** A grant API exists, and an address outside `ADMINS` is admitted to exactly one drive, for GraphQL reads and for sync. Pulling needs only READ; pushing needs WRITE. But with the settings of 14 §3, a member receives a document's content only when the document's own in-document policy grants them read, and no member can create a new document through sync. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q3, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): with `DOCUMENT_PERMISSIONS_ENABLED` on, find the API that grants one address READ or WRITE on one drive and protects a document. Grant READ only, then sync the drive from a second reactor as that address. Passes when a grant API exists, an address outside `ADMINS` is admitted to exactly one drive, and the result says whether sync needs WRITE.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q03), where they still live.

```sh
pnpm spike:q03
```

It takes about a minute and a half, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q03/last-run.json). Addresses are stable; document ids and app keys change on every run.

## Setup

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite and the four enforcement flags on, signed in as the wallet `q3-bot`. Its `auth` section is the hosted column of [14 §3](../../specs/14-security.md#3-settings-per-shape): `enabled`, `resolveIdentity`, `documentPermissions.enabled`, `defaultProtection` and `requireAuthenticatedCaller` all `true`, and `admins` holds one operator address. Renown is the [Renown double](../../../tests/harness/renown/); every caller sends a real bearer token signed by its own app key.
- Identities, all outside `ADMINS`: Carol (READ on drive A), Dave (WRITE on drive A), Eve (no grant), Frank (WRITE on drive B, granted from server code).
- Drives A and B, each with one document, created by the Switchboard. A second document in A, and drive A itself, get an in-document policy (`INITIALIZE_AUTH`, written by the Switchboard as their creator) that grants Carol read, Dave read and execute, and the Switchboard's address read and execute. The first document in A has no policy.
- Second reactors: client peers built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/)), one per member, syncing through the real `gql` channel.
- A variant at the end changes one setting, `defaultProtection: false`, and protects the drive explicitly instead. It is reported separately and decides nothing on its own.

## Observed

### The grant API

| Where                                                                                                           | What                                                                                                                                                                                                                                                                                                                                      | Source                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GraphQL, the `auth` subgraph at `/graphql/auth`, also in the supergraph                                         | `grantDocumentPermission(documentIdOrSlug, userAddress, permission: READ \| WRITE \| ADMIN)`, `revokeDocumentPermission`, `setDocumentProtection(documentIdOrSlug, protected)`, `transferDocumentOwnership`, `grantOperationPermission`; queries `documentAccess`, `documentProtection`, `userDocumentPermissions`, `canExecuteOperation` | Source (`AuthSubgraph` in `@powerhousedao/reactor-api`), and run. The docs don't describe it; they list `auth` only as a reserved subgraph name. |
| Server code: `this.documentPermissionService` on every subgraph (`grantPermission`, `setDocumentProtection`, …) | The same rows, with no caller check. The run granted Frank WRITE on drive B this way, and Frank could then read B.                                                                                                                                                                                                                        | Source (`Subgraph` type), and run through the Switchboard's API object                                                                           |
| Document operation                                                                                              | None. The tables live in the Switchboard's database, not in a document, and don't sync.                                                                                                                                                                                                                                                   | Source                                                                                                                                           |

Who may grant: an address in `ADMINS`, the document's owner, or a holder of an ADMIN grant on it (`canManage`). Dave (WRITE) granting Eve was refused (`Forbidden: You must be an admin of this document to grant permissions`); an anonymous call got `401`. Grants inherit down the drive's `child` relationships: a grant on the drive admits its documents.

### Admission to one drive, over GraphQL

| Caller                     | Drive A | Document in A | Drive B | Document in B |
| -------------------------- | ------- | ------------- | ------- | ------------- |
| anonymous                  | 401     | 401           | 401     | 401           |
| operator (`ADMINS`)        | allowed | allowed       | allowed | allowed       |
| Carol (READ on A)          | allowed | allowed       | refused | refused       |
| Dave (WRITE on A)          | allowed | allowed       | refused | refused       |
| Eve (no grant)             | refused | refused       | refused | refused       |
| Frank (WRITE on B, server) | refused | refused       | allowed | allowed       |

Refusals are `Forbidden: insufficient permissions to read this document` (HTTP 200 with a GraphQL error).

### Sync from a second reactor

- **Admission.** Carol and Dave attach drive A. Carol's attach of drive B and Eve's attach of A fail at `touchChannel` with `Forbidden: insufficient permissions to read this document`. Pulling needs READ on the drive: Carol pulls with READ only.
- **Content is withheld unless the document's policy grants it.** Carol and Dave received every document in drive A, but the document without a policy arrived with 0 of its 1 global operations, and both peers report `SYNCED`. The policed document and the policed drive arrived in full. The reason is in source: with `authEnforcement` on, the Switchboard's sync serving gate is built with `withholdUninitialized: defaultProtection`, which serves only the `auth` and `document` scopes of a document whose policy is uninitialized (`ownPolicy` in `@powerhousedao/reactor`, `buildSyncServingGate` in `@powerhousedao/reactor-api`). In the variant with `defaultProtection: false`, Dave received that document in full.
- **Pushing needs WRITE.** Carol's change to the unpoliced document was refused by the Switchboard (`Forbidden: insufficient permissions to execute operation "INCREMENT" on this document`). It went to her dead letters, her copy shows `ERROR` and keeps the change, and the two copies diverge. Her change to the policed document never left her reactor: her own reactor refused it (`Authorization denied: … may not execute INCREMENT`), because the policy grants her read only. Dave's change was stored under his address and key.
- **A refused member keeps receiving.** After the refusals, Carol received Dave's change to the policed document; her copy converged on the Switchboard's (counter 1001 on both) and reports `SYNCED`.
- **No member can create a document through sync.** Dave (WRITE on A) created a document in A in his reactor. The Switchboard refused its `CREATE_DOCUMENT` (`Forbidden: insufficient permissions to execute operation "CREATE_DOCUMENT" on this document`); it went to his dead letters and was never stored. The push check (`pushSyncEnvelopes` → `canMutate`) runs on the new document's id before any relationship links it to the drive, and with `defaultProtection` a document with no protection row and no parent is protected with no grant on it. In the variant (`defaultProtection: false`, drive A protected explicitly), Dave's new document was stored, Dave could read it, and Eve could not: it inherits the drive's protection once it is linked.

### Protection

- With `defaultProtection`, a drive and a document with no protection row are protected (`documentProtection` answers `protected: true`, owner `null`).
- `setDocumentProtection(drive B, false)` made drive B readable to Eve, but not the document in it, which has no row of its own and stays protected by default. Protecting B again refused Eve again.
- A grant on one document admits to that document only: Eve, granted READ on the document in B, read it and not drive B.
- A document can't be closed to a drive grantee: protecting the document in A explicitly didn't stop Carol, whose drive grant is inherited. Unprotecting it didn't open it to Eve, because a protected ancestor protects it.

## Decision

- **A per-drive admission exists: passes.** The owner's roster sync admits an address with `grantDocumentPermission` on the drive, or with `documentPermissionService.grantPermission` from the index subgraph's own code, and revokes with `revokeDocumentPermission`. Members stay out of `ADMINS`. [04 "Enforcement"](../../specs/04-identity-and-access.md#enforcement)'s note "The docs give no API for per-address grants yet (Q3)" is replaced by these names. The closing paragraph of [13 "Spike outcomes"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships) (no admission per drive) does not apply.
- **Sync needs READ to pull and WRITE to push.** Guests and every roster keep WRITE, as 04 says.
- **Two findings the product owner has to weigh, because 14 §3 as written breaks member sync:**
  1. With `defaultProtection` and `authEnforcement` on, a document's content reaches members only if its in-document policy grants them read. Every workspace document then needs a policy at creation, so the drive gate alone is not enough even in trusted-team mode, unless the flags are off ([14 "What trusted-team mode sets"](../../specs/14-security.md#what-trusted-team-mode-sets) turns `authEnforcement` off, which removes the withholding). Whether a drive default policy can cover this is Q2.
  2. With `defaultProtection` on, a member's Connect can't create any document in the workspace drive through sync. Either creation goes through a bot mutation, or `DEFAULT_PROTECTION` is off and the owner protects each workspace drive explicitly at `createWorkspace` (the variant shows that this keeps non-members out of documents created later).
- The release-shape decision for Q3 in [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships) is the product owner's.

## Notes

- The two-reactor harness signed each peer's bearer token with its URL as the audience; the Switchboard with auth on refuses any audience (`JWT audience is required but your app address has not been configured`), so every peer got 401. Connect sends no audience. The harness now does the same (one line in `tests/harness/two-reactors/index.ts`).
- Index queries that read the `readable-documents` read model still fail for non-admins (it logs `could not start … No search criteria provided` at boot), so this spike reads single documents only.
