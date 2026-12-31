# Q26: replica Switchboards, signatures through a replica, device delegation

**Result on 6.3.0-dev.17: fails as specified, passes with a host-built reactor.** A stock Switchboard can't replicate a drive from another Switchboard. A remote added with `this.syncManager.add` is recorded and survives a restart, but it never calls the owner: the Switchboard builds its reactor with the `switchboard` channel scheme, whose only channel is a passive `polling` channel. The same Switchboard started on a reactor that the caller builds with the `connect` channel scheme and a bearer-token handler replicates the drive with its full history. It keeps the remote across a restart, forwards a Connect's operation to the owner with its signature unchanged, and is admitted by the owner's permission tables as the user its key is delegated to. A remote added on the sending side doesn't fill an empty Switchboard under the settings of 14 §3. It does fill one in a variant with `defaultProtection` off. The delegation was shown with the Renown double; the real-wallet step is open. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q26, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone). Add a remote at runtime with `this.syncManager.add` and restart. Send a Connect-signed operation through the replica and compare its signature on the owner. Delegate the desktop Switchboard's `did:key` through Renown. Sync to an owner that runs permission tables. Passes when the remote survives the restart, the signature is unchanged, the delegation is issued, and the owner admits the key as the member. The row's last clause asks whether a remote added on the sending side fills a Switchboard that doesn't hold the drive yet.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q26), where they still live.

```sh
pnpm spike:q26
```

It takes about two and a half minutes, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q26/last-run.json). Every Switchboard, peer and data directory it starts is stopped and removed before it exits. Keys and ids change on every run; the addresses and outcomes don't.

## Setup

- **The owner.** An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite, the four enforcement flags on, and the hosted `auth` settings of [14 §3](../../specs/14-security.md#3-settings-per-shape): `enabled`, `resolveIdentity`, `documentPermissions.enabled`, `defaultProtection` and `requireAuthenticatedCaller` all `true`, one operator in `admins`. It is signed in as the bot wallet `q26-owner-bot`. Renown is the [Renown double](../../../tests/harness/renown/).
- **The workspace.** The owner's bot creates a drive with documents `d1` and `d2` of the [throwaway model](../../../tests/harness/spike-model/). Each of the three has an in-document policy (`INITIALIZE_AUTH`, written by the bot) that grants read and execute to Alice, Bob and the bot. The operator grants Alice WRITE on the drive in the permission tables. Bob gets READ later, in part (e).
- **[`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q26/subgraph.ts)**, loaded on every Switchboard: `q26AddRemote` calls `this.syncManager.add(name, DriveCollectionId.forDrive(id), { type: "gql", parameters: { url } })`, the path the docs give ("Sync drives between reactors", "Sync on the server"). `q26Remotes` lists the remotes with their channel's class.
- **A stock replica** (part a): the harness Switchboard, under the same settings with Alice in `admins`, signed in as Alice's wallet (its key delegated to her address).
- **A host-built replica** (parts b to g), [`replica.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q26/replica.ts): `startSwitchboard(config, { reactor })` on a reactor built with `applySwitchboardReactorDefaults(…, { channelScheme: ChannelScheme.CONNECT })`, `withJwtHandler` (a bearer token for the Switchboard's own key and the delegated address, no audience, as Connect sends) and `withAdditionalChannelFactory("polling", new GqlResponseChannelFactory(…))`, so it can also serve its own Connect. The store is PGlite in the data directory (`createReactorKysely`). Its key is the Switchboard's own key file (`<dataDir>/.ph/.keypair.json`). The double issues a credential of kind `device` that binds the key to Alice's address, and the Switchboard signs in as her. Settings are those of 14 §3 with Alice in `admins`.
- **Connects**: client peers built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/)), attached to a replica's GraphQL endpoint.
- **Cutting the replica off** (part e1): the script fails every `fetch` to the owner's origin for a few seconds, as a lost connection does.

## Observed

### (a) `this.syncManager.add` on a stock Switchboard: the remote survives, but nothing replicates

| Check                               | Result                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `q26AddRemote` returned             | `channelType: "gql"`, `channelClass: "GqlResponseChannel"`                       |
| Drive on the replica within 15 s    | No                                                                               |
| Remotes on the owner, before, after | 0, 0: the replica never opened a channel                                         |
| After a restart on the same data    | Same key; the remote is listed with the same name, URL and class; still no drive |

From source (`server-B4yaG3ob.mjs` in `@powerhousedao/switchboard`, `index.js` in `@powerhousedao/reactor`):

- `applySwitchboardReactorDefaults` sets the channel scheme to `ChannelScheme.SWITCHBOARD` unless the caller passes another. `startSwitchboard` never passes one.
- `schemeChannelDescriptor("switchboard")` gives `GqlResponseChannelFactory`, whose `instance()` returns a `GqlResponseChannel` whatever `channelConfig.type` says. That channel only answers polls; it sends no request.
- The Switchboard's reactor has no `withJwtHandler`, so even an active channel would call the owner without a token, and an owner with `requireAuthenticatedCaller` refuses it.
- `remoteDrives` (`--remote-drives`, `remote.url`) calls the same `syncManager.add` with `type: "gql"` at start, so it gets the same passive channel. It also names each remote `remote-drive-<id>-<random uuid>`, so each start would add one more record. Source only; not run.
- Remotes are stored by `remoteStorage.upsert` and read back in `SyncManager.startup()`, except session-scoped ones. That is why the record survives.

### (b) The host-built replica replicates the drive with its history

Remote added through the same `q26AddRemote`: `GqlRequestChannel`. Within seconds, operation counts per scope matched the owner's for the drive (global 2, auth 1, document 4), `d1` (2, 1, 2) and `d2` (1, 1, 2), and `d1`'s history matched entry for entry (scope, index, type). The Switchboard's identity (`renown.did`) was the device key. The owner held one remote for it afterwards.

### (c) Signatures through the replica: unchanged both ways

- **Connect to owner.** Alice's Connect, attached to the replica, ran `INCREMENT` on `d1`. The owner stored it with the same action id, address, app key (Alice's Connect key, `app.name` `issueyard-user`) and `signatures` array as her Connect and the replica. Neither the replica nor the owner signed it again.
- **Owner to Connect.** The owner's bot ran `INCREMENT` on `d2`. Alice's Connect received it through the replica with the bot's address, the owner's key (`app.name` `switchboard`) and the same signatures.

### (d) Restart of the host-built replica: the remote survives and resumes

The replica and Alice's Connect stopped. The owner's bot ran `INCREMENT` by 1000 on `d1`, and the replica restarted on the same data directory. It had the same key and listed its remote (`GqlRequestChannel`), plus the `polling` remote its Connect had opened. It received the owner's write (counter 1011) without anything adding the remote again.

### (e) Which identity the replica presents, and which checks the owner runs

The replica presents its own bearer token: its device key, with the address the credential binds it to (Alice's). The owner's trust policy looked the key up at the double and found the credential. The permission tables admitted the replica with Alice's grant.

- **e1. In-document policy: checked on the owner against the signer of each operation.** While the replica was cut off, the owner's bot removed Alice's execute grant on `d2` (`REMOVE_GRANT`). Alice's Connect then ran `INCREMENT` by 7 through the replica. Her Connect and the replica applied it (their copy of the policy still granted her). After the link returned, the owner stored it with `deniedReason: "no grant permits this operation"`. The replica and the Connect received the revoke, re-ran the operation after it (`skip: 1`) and denied it too. Every side converged on counter 102, with no dead letter.
- **e2. Permission tables: checked on the owner against the replica's identity, which is the user's address.** Bob's own device replica (key delegated to Bob) added the remote before Bob had any grant. `touchChannel` was refused (`Forbidden: insufficient permissions to read this document`), and the sync manager dropped the remote. After the operator granted Bob READ on the drive, the same add succeeded and the drive arrived. Bob's Connect ran `INCREMENT` by 5 through his replica. His replica applied it (1016), and the owner refused the push (`Forbidden: insufficient permissions to execute operation "INCREMENT" on this document`). It went to the replica's dead letters, and the owner stayed at 1011.

So Alice, whose replica holds WRITE, is allowed, and Bob, whose replica holds READ, is denied, both through a replica. The tables never see the Connect's own identity through a replica: they see the replica's credential. They decide by the member's grants only because the device key is delegated to the member's own address.

### (f) Delegating the replica's key: shown with the double

The double issued a `device` credential binding the replica's key to Alice's address. The owner and the peers fetched and verified it (four lookups for that key, each `found: true`), and the owner admitted the key as Alice in parts (b) to (e).

What the installed source offers to delegate a key that isn't Connect's own:

- **Connect**: `openRenown()` in `@powerhousedao/reactor-browser` opens `<renown>/?app=<Connect's did>&connect=<Connect's did>&…`. In a desktop shell it runs `consoleLogin(renown, …)` for Connect's own Renown instance. No Connect path names another key.
- **`ph login`** runs `consoleLogin` for the CLI's key file. It opens `<renown>/console?session=<uuid>&connect=<did>&app=<did>`, polls `<renown>/api/console/session/<uuid>`, and stores the credential in `.ph/.renown.json`. Q20 showed that `ph run switchboard` signs with that key when `PH_USER_DATA_DIR` points at the folder that holds `.ph/`.
- **The desktop shell's sign-in page** (`@powerhousedao/desktop`, `dist/sign-in/sign-in.js`) runs the same console flow for the shell's own Renown instance, then calls the Tauri commands `saved_credential` and `start_stack`. Which key that instance holds was not determined from the minified code.
- **`createDelegation`** in `@renown/sdk` signs a statement with Connect's session key that names another `did:key`, with no wallet step. On this version `DELEGABLE_OPERATIONS` is `["PUBLISH_WORKFLOW"]`, so it can't cover document writes.

### (g) A remote added on the sending side: refused under 14 §3

The host-built replica stands in for the desktop. It created and owns a drive with one document (both policed, granting Alice and the cloud's bot). It then added a remote naming a cloud Switchboard that doesn't hold the drive.

| Cloud settings                                                                           | Result                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14 §3, no grant                                                                          | `touchChannel` refused: `Forbidden: insufficient permissions to read this document`. Nothing stored on the cloud.                                                                                                                                              |
| 14 §3, the operator (in `admins`) first grants Alice WRITE on the drive and document ids | Both grants refused: `Forbidden: insufficient permissions`. The ids don't exist on the cloud yet. Then the same `touchChannel` refusal.                                                                                                                        |
| **Variant, labelled:** 14 §3 with `defaultProtection: false`                             | Filled within 20 s: drive and document on the cloud with the same counts per scope as on the desktop (drive 1/1/3, document 2/1/2), no dead letter. Without default protection, the drive is readable by any authenticated caller until something protects it. |

## Decision

| Part                                                                                | Result                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A runtime remote replicates, and survives a restart                                 | **Fails on a stock Switchboard** (the record survives, nothing replicates). **Passes on a host-built reactor** with the `connect` scheme and a JWT handler.                                                  |
| A Connect-signed operation keeps its signature through the replica, and the reverse | **Passes** (host-built replica).                                                                                                                                                                             |
| The owner's checks through a replica                                                | **Passes, with a limit.** The tables check the replica's credential address. The policy checks each operation's signer. A replica only gets its user's own grants because its key is delegated to that user. |
| Delegating the replica's key to the user                                            | **Passes with the double.** Real wallet: open. Connect has no path that delegates another key; `ph login` does, for the key file in its folder.                                                              |
| The owner admits the key as the member                                              | **Passes** (credential verified, table grant of the delegated address applies).                                                                                                                              |
| A sending-side remote fills an empty Switchboard                                    | **Fails under 14 §3**: the cloud refuses `touchChannel` for a drive it doesn't hold, and no one can grant on it first. **Passes in the variant** with `defaultProtection` off.                               |

What this means for the release:

- **Replication itself works only with a host-built reactor.** A replica needs code that builds the reactor with `ChannelScheme.CONNECT`, a JWT handler and the `polling` factory. `startSwitchboard` accepts one as `options.reactor`. A Switchboard plugin's `transformServerOptions` runs before the reactor is built (`initServer`), so the desktop's bootstrap plugin could hand one over. This run passed it as `deps.reactor` and did not go through a plugin. The host-built reactor also bypasses the store and read-model wiring that `startSwitchboard` does for its own reactor (the drive-node view, worker pools, the attachment read model); this run needed none of them. The product owner decides whether that is acceptable or whether the [minimum topology](../../specs/16-testing-and-verification.md#minimum-topology) ships.
- **The workspace move can't run as specified under 14 §3.** The cloud refuses a drive it doesn't hold. Either the move runs with `DEFAULT_PROTECTION` off on the cloud and the cloud protects the drive itself once it arrives (Q3's finding 2 already points at that setting), or the cloud reaches the desktop for the move (13's fallback), or the move isn't built.
- **13's Q12 line ("a Switchboard syncs a drive another Switchboard serves") is wrong for a stock Switchboard.** The docs describe `remote.url` and `this.syncManager.add`; the installed Switchboard can't act on either.
- Spec sections that change if the product owner keeps replicas (with a host-built reactor): [02 "Roles a Switchboard plays"](../../specs/02-architecture.md#roles-a-switchboard-plays) (the Replica row), [02 "The account registry"](../../specs/02-architecture.md#the-account-registry) (`attachReplica`; re-adding at start is not needed), [02 "One authoritative Switchboard per workspace"](../../specs/02-architecture.md#one-authoritative-switchboard-per-workspace) (first sentence), [02 "Moving a workspace to a cloud home"](../../specs/02-architecture.md#moving-a-workspace-to-a-cloud-home) step 3, [04 "Devices"](../../specs/04-identity-and-access.md#devices) step 1 (the delegation isn't from Connect), [15 "Desktop bootstrap"](../../specs/15-deployment-and-operations.md#desktop-bootstrap) step 8, the desktop row of [15 "Bot identity"](../../specs/15-deployment-and-operations.md#bot-identity), and [15 "Move a workspace to a cloud home"](../../specs/15-deployment-and-operations.md#move-a-workspace-to-a-cloud-home). If the minimum topology ships instead, the sections are those [16](../../specs/16-testing-and-verification.md#minimum-topology) lists, plus the same 02, 04 and 15 sections. This spike changes none of them; the decision is the product owner's at M0 exit.

## Finish with a real wallet

The spike replaced only the wallet signature at Renown. The desktop's first run now delegates the Switchboard's key itself ([15 "Desktop bootstrap"](../../specs/15-deployment-and-operations.md#desktop-bootstrap), step 8): after the claim, the first-run page asks the local Switchboard to start Renown's console session for its own `did:key`, the same session `ph login` opens for the CLI's key (`consoleLogin` in `@renown/sdk`), and the user approves it in a new tab. The real-service check is step 4b of the [wallet checklist](../wallet-checklist.md), on the stack started in its step 0:

1. In the stack's output, find `Switchboard identity initialized: did:key:…` and write the DID down.
2. After the sign-in of checklist step 1, the first-run page shows "Let this device act for you" with **Approve on Renown**. Click it. A new tab opens `https://www.renown.id/console?session=…&connect=<did>&app=<did>`. Check that `connect` is the DID from step 1. Connect **the same wallet** you signed in with, and authorize the DID.
3. Back on the first tab: within a few seconds the page shows "No workspace yet". The stack's output has `"event":"host_key_delegated"` with your address, and `<data dir>/.ph/.renown.json` holds `user.address`, your address.
4. Check that Renown serves the credential, with the lookup Connect makes for every operation the Switchboard signs:

   ```sh
   curl -s "https://www.renown.id/api/auth/credential?address=<your address>&chainId=1&appId=<the DID>"
   ```

   Pass: the answer's `credential` is not `null`.

Steps 2 to 4 prove that the real service delegates the desktop Switchboard's key to the user's address through the first-run page. With the double, the same flow made the Switchboard sign as the user without a restart, and Connect accepted a drive it wrote as the bot ([`host-key.e2e.ts`](../../../tests/e2e/desktop/host-key.e2e.ts)). That the owner admits such a key was shown in part (e), and it doesn't depend on which service signed the credential.

## Notes

- Cutting the replica off fails `fetch` for the owner's origin in the script's process. The gql channel uses the global `fetch` when its remote has no `fetchFn`, which is the case for a remote added through a subgraph. Whether a request was made while cut off depends on the poll timer (0 or 1 in the runs); the result above doesn't depend on it.
- A refused `touchChannel` makes `syncManager.add` throw, and the remote isn't kept (part e2). A replica that adds a remote before the owner admits it must add it again.
