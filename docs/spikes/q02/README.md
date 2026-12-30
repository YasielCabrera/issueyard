# Q2: do in-document grants with reactor-group rosters decide who may write?

**Result on 6.3.0-dev.17: partial.** A grant that names a `powerhouse/reactor-group` decides who may write, on the Switchboard and in a reactor built as Connect builds its own, online and through an offline sync. A drive's policy does not reach documents created in it afterwards. Two findings outside the question also block the enforced-roles release as specified: under the settings of 14 §3 the Switchboard refuses a document that a member creates in her Connect, and a document the Switchboard creates has no creator, so the first `INITIALIZE_AUTH` anyone sends sets its policy. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q2, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): turn on `documentDecisions`, `authEnforcement` and `authGroups` on Connect and on the Switchboard. Grant a `powerhouse/reactor-group` on a document and dispatch as an address inside and outside the group, online and through an offline sync. Set a default policy on a drive and create a document in it. Record the group's state shape and operations. Passes when the grant decides on both sides, the new document inherits the drive's policy, and the group's shape is written into 03.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q02), where they still live.

```sh
pnpm spike:q02
```

It takes about two minutes, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q02/last-run.json). Addresses are stable; app keys and document ids are fresh on every run.

## Setup

- **Switchboard**: in-process, PGlite, signed in as the wallet `q02-bot` through the [Renown double](../../../tests/harness/renown/). Settings on, from 14 §3: `auth.enabled`, `auth.resolveIdentity`, `auth.documentPermissions.enabled`, `auth.defaultProtection`, `auth.requireAuthenticatedCaller`, and `auth.admins` set to one operator address that never writes a document. The four flags `documentDecisions`, `authEnforcement`, `authGroups` and `authConditions` are on. Not set to 14 §3's values, because the harness doesn't set them and they don't touch this question: `DOCUMENT_MODEL_SUBGRAPHS_ENABLED` (on, 14 says off), `INSPECTION_ENABLED` (on), `INSPECTION_ADMIN_ENABLED` and `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` (off), no exempt paths. `mcp` and `workflows` are off.
- **Peers**: four reactors built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/README.md)), each signing as its own identity and sending Connect's bearer token. Each registers the spike model and `powerhouse/reactor-group`, which Connect gets from `@powerhousedao/powerhouse-vetra-packages`.
  - Alice and Carol are in the group. Carol is removed while she is offline.
  - Mallory is outside the group.
  - "raw" is outside the group and runs with the four flags off. It stands for a member with a raw client.
- **Drive gate**: the operator grants each peer `WRITE` in the permission tables (`grantDocumentPermission`) on the drive and on each document, so the in-document grants are what decides.
- **Documents**, each created by the bot in one drive:
  - The roster: a `powerhouse/reactor-group` with Alice and Carol. Its own policy lets the bot execute and anyone read.
  - The issue: the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/), with the policy `{ group: <roster> }` execute on `global`, the bot execute on everything, and anyone read.
- Helpers specific to this spike are in [`enforced.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q02/enforced.ts), which Q6 shares. The observer there keeps each operation's `deniedReason`, which the harness's observer drops.

## Observed

### 1. On the Switchboard

| Write                                      | Stored on the Switchboard                                                   | State       |
| ------------------------------------------ | --------------------------------------------------------------------------- | ----------- |
| Alice `INCREMENT 1`, synced up             | applied                                                                     | counter 1   |
| raw `INCREMENT 100`, synced up             | stored with `deniedReason: "no grant permits this operation"`, `error` null | counter 1   |
| Carol `INCREMENT 100000` after her removal | stored with the same `deniedReason`                                         | not applied |

`evaluateActions` on the Switchboard, asked with each caller's token, returned `ALLOW` for Alice and `DENY` with reason "no grant permits this operation" for Mallory.

### 2. In a Connect-style reactor

- Alice's write applied locally.
- Mallory's write was refused at dispatch:
  - The write handle rejected with `JobFailedError: Authorization denied: <address> may not execute INCREMENT in scope "global" of document <id>`.
  - Nothing was stored on her reactor, so nothing synced.
  - This differs from the installed docs (`03-documents-and-drives/01-how-the-reactor-stores-documents.md`), which say a denied action is stored with its outcome and the job reaches `READ_READY`.
  - The same happened to the bot when its grant didn't cover the operation (Q6), and to Mallory's `ADD_MEMBER` on the owned roster.
- The peers with the flags on (Alice, Carol, Mallory) received raw's operation with its `deniedReason` and kept counter 1.
- raw's own reactor (flags off) stored its operation without a verdict and shows counter 101. Every side reports `SYNCED` with no dead letter. The copies diverge silently, as Q18's forged operation did.

### 3. Through an offline sync

- **Mallory, outside the group, edits offline.** Her own reactor refuses the write at dispatch, as online. Nothing is stored, so nothing reaches the Switchboard when she reconnects.
- **Carol is removed while she is offline.** She edits once before the bot's `REMOVE_MEMBER` (`+10000`) and once after it (`+100000`). Both writes report `applied` on her reactor; before she reconnects her counter is 110,001. After the sync:
  - Switchboard: the first edit applied; the second is stored with `deniedReason: "no grant permits this operation"`.
  - Carol: her reactor re-evaluated its history when the removal arrived. The second edit is stored again at the next index with `skip: 1` and the same `deniedReason`, so her counter is 10,001.
  - Alice and Mallory: the same history and counter as the Switchboard.
  - Sync status is `SYNCED` everywhere, and no side has a dead letter.
  - Nobody is told. The verdict exists only as `deniedReason` on the stored operation. Carol's write handle had already reported `applied`.

### 4. A drive policy and new documents

The bot set an `INITIALIZE_AUTH` on the drive: the roster executes, the bot executes, anyone reads. The drive's `auth` scope holds that policy.

| Case                                                                                                                                   | Observed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The bot creates a document in the drive afterwards                                                                                     | Its `auth` is `{ version: 0, grants: [] }`, which the reactor treats as open. Mallory's `INCREMENT` applied on her reactor and on the Switchboard. **No inheritance.** The source agrees: the decision model reads only the target document's `document` and `auth` streams, plus the groups its grants name (`authProjection` and `groupsProjection` in `@powerhousedao/reactor`). `reactor-drive` has no policy code.                                                                                                                                                                             |
| The document is created with the policy in its initial state (`newDocument(type, { initialState: { auth: { version: 1, grants } } })`) | The Switchboard and both peers hold the policy. Mallory's write was refused at dispatch, and Alice's applied.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Alice creates a document in the drive from her Connect                                                                                 | Refused. Her outbox moved it to the dead letter with `Forbidden: insufficient permissions to execute operation "CREATE_DOCUMENT" on this document` (`FORBIDDEN`, from `pushSyncEnvelopes`). Her copy is in `ERROR` and the Switchboard never stores the document. She holds `WRITE` on the drive in the permission tables. This comes from the drive gate under `DEFAULT_PROTECTION` (Q3's subject), not from the grants.                                                                                                                                                                           |
| The bot creates a document; Alice and then the bot send `INITIALIZE_AUTH`                                                              | A document the Switchboard creates has an empty `publicKey`: the `CREATE_DOCUMENT` input in Q6 shows `signing.publicKey: {}`. So it has no creator, and the source then lets any subject the policy admits initialize it (`applyInitializeAuthAction`). Alice's `INITIALIZE_AUTH` applied on her reactor. The Switchboard stored only the bot's. Alice's copy then went to `ERROR` with the dead letter `Auth scope already initialized … INITIALIZE_AUTH is valid only at auth revision zero`. Both used the same grants here; with different grants the two copies would hold different policies. |

### 5. The group document

- A roster with a policy (the bot executes) refused Mallory's `ADD_MEMBER` of herself at dispatch.
- A roster created **without** a policy accepted Mallory's `ADD_MEMBER` of herself on her reactor and on the Switchboard. An uninitialized policy is open, and that includes a roster's members.

The group document as stored:

- `header.documentType`: `powerhouse/reactor-group`. File extension `.phrg`.
- `state` scopes: `auth`, `document`, `global`, `local`.
- `state.global`: `{ name: string, description: string, members: string[] }`, initially `{ name: "", description: "", members: [] }`. Addresses are stored as given and compared without case.
- `state.local`: `{}`.

Its operations, all in the `global` scope:

| Operation               | Input                      | Errors                                                                | Rule (from the model's reducer)                                        |
| ----------------------- | -------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `SET_GROUP_NAME`        | `{ name: String! }`        | `InvalidGroupName`                                                    | Trimmed, non-empty, at most 200 characters                             |
| `SET_GROUP_DESCRIPTION` | `{ description: String! }` | `InvalidGroupDescription`                                             | At most 2,000 characters                                               |
| `ADD_MEMBER`            | `{ address: String! }`     | `InvalidMemberAddress`, `DuplicateMember`, `GroupMemberLimitExceeded` | Non-empty, not already a member (ignoring case), at most 1,000 members |
| `REMOVE_MEMBER`         | `{ address: String! }`     | `MemberNotFound`                                                      | Must be a member (ignoring case)                                       |

These facts about how groups and policies work come from the source, and the run agrees with each:

- Only `ADD_MEMBER` and `REMOVE_MEMBER` change a decision (`groupMembershipActionTypes`).
- A group's own policy can't name another group (`GroupPrincipalNotAllowedError`).
- A policy is `{ version, grants, creator? }` in the `auth` scope, with these operations: `INITIALIZE_AUTH` `{ version, grants }`, `SET_GRANT` `{ grant }`, `REMOVE_GRANT` `{ id }` and `MOVE_GRANT` `{ id, index }`.
- A grant is `{ id, description, effect: allow | deny, principal: { anyone } | { address } | { group: <document id> } | { match }, capability: { can: read | execute, scope?, operation? }, where? }`.
- Evaluation is default-deny, and the last applicable grant wins.
- A policy holds at most 100 grants.
- On a document with no creator, the policy must keep a grant that executes on `auth`.
- The roster's members are served to everyone who may read a document whose policy names the roster (`ModelReadGate`).

### Where each fact comes from

- From the docs: the four flags and their order, `useCanExecute` and `evaluateActions`, the job stages, the settings.
- From the installed source: the grant and group shapes and rules, no drive inheritance, the creator rule, and that Connect registers `reactor-group` through `powerhouse-vetra-packages`.
- From the run: everything in the tables and lists above.

## Decision

The release-shape decision is the product owner's, in [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships). For it:

- **Grants decide: passes.** On the Switchboard, in a Connect-style reactor, and through an offline sync. A revocation that lands while a member is offline turns her later edit into a denied operation on every enforcing peer, as [04](../../specs/04-identity-and-access.md#enforcement-per-shape) expects. `evaluateActions` predicts correctly.
- **Drive default: fails.** This is 16's fallback "If only the drive default is missing": [04 "Roles as rosters"](../../specs/04-identity-and-access.md#roles-as-rosters), where the bot stamps `INITIALIZE_AUTH` on sync. The run found a better-placed alternative that 04 doesn't list: the creating client writes the template into the document's initial state, which holds on every peer and works offline. The fallback as written has two problems:
  - A document Connect creates is signed by its creator, and the source allows only the creator to initialize a signed document. Not run, because of the next point.
  - A document the bot creates has no creator, so whoever initializes first wins.
- **Group shape: recorded above.** It isn't written into 03, because the brief allows that only if Q2 passes.
- **Blockers outside Q2's question.** Each holds in both release modes, so they go to the product owner with this result:
  1. Under `DOCUMENT_PERMISSIONS_ENABLED` and `DEFAULT_PROTECTION`, a member's Connect can't push a document she creates. The Switchboard refuses `CREATE_DOCUMENT`. Q3 should confirm how to grant creation. Until then, nothing a member creates in Connect, offline included, reaches the owner.
  2. Every roster and every document must be born with a policy. Otherwise any admitted address can join a roster or set the policy first.
  3. A peer with the flags off diverges silently. This confirms the fleet rule in 14 §3.
  4. A write denied at dispatch fails its job and isn't stored. So "Changes that didn't apply" sees a local denial only as the error of the write or dispatch call, and a denial after sync only as `deniedReason` on a stored operation, with no dead letter and status `SYNCED`.
- **Unexplained.** On several documents created after the peers attached, and on one document with no policy, the Switchboard's sync status stayed `OUTGOING` while the peers reported `SYNCED`. Some peers' copies lacked operations the Switchboard held, for example the bot-created child in section 4 on Alice's copy. The spike didn't chase this; it is part of the drive-gate behaviour Q3 covers.
