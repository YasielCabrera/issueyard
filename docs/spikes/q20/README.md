# Q20: do the Switchboard's own writes pass under document permissions and authEnforcement?

**Result on 6.3.0-dev.17: passes, with the grant in the document's policy, not in the permission tables.** A processor's `module.dispatch` and a mutation's `request.clients.write` both write as the Switchboard's key and signed-in address. Both pass when the document's in-document policy grants that address, and both are refused when the policy doesn't. A grant in the Switchboard's permission tables changes nothing for either write. `ph run switchboard` signs with the `ph login` identity (shown with the Renown double; the wallet step is left to the user). `ph run vetra` with the four flags on opens Vetra Studio, and a `reactor-mcp` write is stored and reaches Studio. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q20, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): with `DOCUMENT_PERMISSIONS_ENABLED` and `authEnforcement` on, grant the Switchboard's signer on one drive. A processor writes with `module.dispatch` and a mutation writes with `request.clients.write`. Record the signer of each stored operation. Repeat without the grant. Repeat once with a Switchboard signed in through `ph login` and started with `ph run switchboard`. Then start `ph vetra` with the four flags on and create a document with `reactor-mcp`. Passes when both writes are stored under the Switchboard's app key with the grant and both are refused without it; `ph run switchboard` signs with the `ph login` identity; Vetra Studio opens and the `reactor-mcp` write is stored.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q20), where they still live.

```sh
pnpm spike:q20
```

It takes about three minutes and runs the four parts in turn, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q20/last-run.json). Part (d) uses ports 27879 (Switchboard) and 22879 (Vetra Studio) and is skipped with `not run: port … is in use` when either is taken. Every process the spike starts is stopped before it exits.

## Two grant layers

The procedure says "grant the Switchboard's signer on one drive". Two different things can grant, and the spike tries both:

| Layer                                                                                                     | Checks                                                                           | Decides internal writes?                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission tables (`DOCUMENT_PERMISSIONS_ENABLED`, `grantDocumentPermission`, see [Q3](../q03/README.md)) | The caller of a GraphQL, sync or MCP request, by the address in its bearer token | No. `module.dispatch` calls the reactor client directly (`createReactorHostModuleBase` in `@powerhousedao/reactor`), and `request.clients.write` is the Switchboard's shared write client, not one per caller (`RequestClientBinder` in `@powerhousedao/reactor-api`). Neither passes through the tables. Source, confirmed by the run. |
| In-document policy (`auth` scope: `INITIALIZE_AUTH`, `SET_GRANT`; enforced with `authEnforcement`)        | The signer of every action the reactor executes, by its address                  | Yes. The executor evaluates the document's policy for every signed action. Docs (03-documents-and-drives, "How the reactor stores documents") and run.                                                                                                                                                                                  |

## Setup

- **Parts (a) and (b).** An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite, the four flags on, signed in as the wallet `q20-bot` through the [Renown double](../../../tests/harness/renown/), with the hosted `auth` settings of [14 §3](../../specs/14-security.md#3-settings-per-shape): `enabled`, `resolveIdentity`, `documentPermissions.enabled`, `defaultProtection`, `requireAuthenticatedCaller` all `true`, `admins` = one operator address. It loads the [throwaway model](../../../tests/harness/spike-model/), [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q20/processor.ts) and [`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q20/subgraph.ts).
  - The processor watches every spike document. When an item labelled `q20-trigger:<id>` is added, it writes an item into document `<id>` with `module.dispatch.execute`.
  - The subgraph's mutation `q20Write(documentId, tag)` checks the caller with `assertCanWrite`, as the docs say, then writes an item with `request.clients.write.execute` and returns the job's outcome.
  - The operator grants Alice WRITE on the drive in the tables. The operator's Connect (a client peer) creates a trigger document and three targets in the drive, because a member can't push a new document under `defaultProtection` (see Q3): **P0** has no policy; **P1** has a policy that lets anyone read and Alice execute, and doesn't name the bot; **P2** adds a grant that lets the bot's address execute.
  - For each target, Alice's Connect adds a trigger item (the processor path), and Alice calls `q20Write` with her bearer token (the mutation path). Then the operator grants the bot's address WRITE on the drive in the tables, and every write runs again.
- **Part (c).** The real `ph-cli login --renown-url <console>` in a scratch directory. The console is a spike-local stand-in for Renown's `/console` page and its `/api/console/session/:id` poll; credential lookups go to the Renown double. A stub `xdg-open` stands in for the browser: opening the page is the moment the person signs with the bot's wallet, and the stand-in signs a credential for the CLI's key with the test wallet `q20-hosted-bot`. Then `ph-cli run switchboard --port <free> --strictPort` from the project root, with `PH_USER_DATA_DIR` set to the scratch directory (so it reads `<dir>/.ph/.keypair.json` and `.renown.json`), `RENOWN_URL` set to the double, and `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION`, `REQUIRE_AUTHENTICATED_CALLER` set to `true` and `ADMINS` to an operator. The operator creates a drive with `createEmptyDocument`, which the Switchboard writes, and the spike reads the signer of its operations over GraphQL.
- **Part (d).** `ph-cli run vetra --switchboard-port 27879 --connect-port 22879` from the project root, with `PH_USER_DATA_DIR` set to a fresh directory and `RENOWN_URL` set to the double. The four flags come from `powerhouse.config.json`. The `vetra` host turns on no Switchboard auth, so its policy is `OPEN`. The spike calls `createDocument` on `reactor-mcp` at `/mcp` (JSON-RPC over HTTP) to create a group document in the Vetra drive, reads the stored operations over GraphQL, then opens Vetra Studio in headless Chromium and reads the document from the page's own reactor (`window.ph.reactorClient`). The project's `/d/$driveSlug` route is NotFound in M0, so the drive page can't show it. [`vetra-studio.png`](vetra-studio.png) is the screenshot.

## Observed

### (a) With the grant: pass

| Target                              | Processor (`module.dispatch`)                                                                                              | Mutation (`request.clients.write`) |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| P2, policy grants the bot's address | Stored, job `READ_READY`, action `applied`. Signer: the bot's address and the Switchboard's key, `app.name` `switchboard`. | Same                               |
| P0, no policy                       | Stored, same signer                                                                                                        | Same                               |

The processor's `module.host` was `{ key: <the Switchboard's key>, address: <the bot's address, EIP-55 case>, requiresPerson: true }`.

### (b) Without the grant: pass

| Target                          | Processor                                                                                                                                                                                                    | Mutation                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| P1, policy doesn't name the bot | Not stored. `dispatch.execute` returned the job as `PENDING`; the job ended `FAILED` with `AuthorizationDeniedError: Authorization denied: 0x8E80… may not execute ADD_ITEM in scope "global" of document …` | Not stored. The resolver's `await write.readable` threw, and the caller got the same message as a GraphQL error. |

- A grant of WRITE on the drive to the bot's address in the permission tables changed no outcome: P0 and P2 stored, P1 refused, both before and after it.
- "Without the grant" means a policy that doesn't name the bot. A document with no policy (P0) is open to the bot whatever the tables say, so the bot is refused only where a policy exists.
- A denial fails the job. The docs describe an action outcome of kind `"denied"` in `job.result.actions`; on this version the job fails instead, and no operation is stored.

### (c) `ph run switchboard` signed in through `ph login`: shown with the Renown double

- `ph login` exited 0 and printed `Successfully authenticated!` with the wallet's address. It wrote `.ph/.keypair.json` and `.ph/.renown.json` (key `user`, with the address, the `did:pkh` and the credential).
- `ph run switchboard` logged `Switchboard identity initialized: <did>` with the same DID that `ph login --show-did` printed, and `Renown credentials will be verified against <the double>`.
- The drive it wrote is signed with the wallet's address (EIP-55 case) and that DID, `app.name` `switchboard`.
- `ph login --show-did` revalidates the stored user against `--renown-url`, or `https://www.renown.id` without it. Run once without the flag, against a non-default Renown, it emptied `.renown.json`, and the Switchboard then signed with an empty address. The script passes the flag; step 4 of [15 "Signing in a hosted bot"](../../specs/15-deployment-and-operations.md#signing-in-a-hosted-bot) needs it too when the fleet's Renown is not the default.

### (d) `ph run vetra` with the four flags on: pass

- The Switchboard logged `Reactor feature flags enabled: documentDecisions, authEnforcement, authGroups, authConditions` and `Authorization service initialized (policy: OPEN)`.
- `createDocument` through `reactor-mcp` returned the new document. Its stored operations are signed by the Switchboard's key with an **empty address**: the vetra Switchboard isn't signed in.
- Vetra Studio opened on the project's home page ("No workspace yet"). Its own reactor held the new document with both operations and the same signer.
- Connect accepted those empty-address operations with `authEnforcement` on. Studio's browser asked the Renown double only `GET /api/switchboard` (404, the double's answer), and made no credential lookup.

## Decision

- **Q20 passes with the grant in the in-document policy.** [14 §4](../../specs/14-security.md#4-authorization-invariants) "The bot is not an admin" holds as written: the bot's writes pass because each document's policy grants its signer. The grant is per document; a drive-wide default is Q2. The policy grants the bot's **address**, so on a desktop, where the bot's key is delegated to the user's own address, the policy can't tell the bot from the user. That is what 14 §4 already says.
- The permission tables don't gate the bot's own writes at all. They gate only callers. A processor or mutation that writes on behalf of a caller must check the caller itself (`assertCanWrite`), as the docs say.
- **A hosted bot can sign in with `ph login` and start headless from the two files**, as 15 describes, with `PH_USER_DATA_DIR` pointing at the folder that holds `.ph/`. Step 4 should run `ph login --show-did --renown-url <the fleet's Renown>`.
- **Vetra development works with the flags on**, so the fallback (a flags-off `ph vetra` with its own `PH_USER_DATA_DIR`) is not needed.
- The release-shape decision for Q20 in [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships) is the product owner's.

## Finish part (c) with a real wallet

The spike replaced only the wallet signature at Renown. To finish part (c), on a workstation in this checkout:

1. Create or pick the bot's wallet. It must be one you use for nothing else.
2. In an empty directory, for example `~/q20-bot`, run `<repo>/node_modules/.bin/ph-cli login`. A browser opens on `https://www.renown.id/console?…`. Connect the bot's wallet and authorize the CLI's DID. The command prints `Successfully authenticated!` and the wallet's address.
3. Run `<repo>/node_modules/.bin/ph-cli login --show-did` there. Write down the DID.
4. From the repository root, start the Switchboard:

   ```sh
   PH_USER_DATA_DIR=~/q20-bot AUTH_ENABLED=true RESOLVE_CALLER_IDENTITY=true \
   DOCUMENT_PERMISSIONS_ENABLED=true DEFAULT_PROTECTION=true \
   REQUIRE_AUTHENTICATED_CALLER=true ADMINS=<your own address> \
   node_modules/.bin/ph-cli run switchboard --port 27901 --strictPort
   ```

5. Look for `Switchboard identity initialized: <the DID from step 3>` in its log.
6. Get a bearer token for your own address: in a directory where you ran `ph-cli login` with your own wallet, run `TOKEN=$(<repo>/node_modules/.bin/ph-cli access-token --expiry 1h)`. Then create a drive, which the Switchboard writes:

   ```sh
   curl -s http://127.0.0.1:27901/graphql -H "content-type: application/json" \
     -H "authorization: Bearer $TOKEN" \
     -d '{"query":"mutation { createEmptyDocument(documentType: \"powerhouse/document-drive\") { id } }"}'
   ```

   Then read `documentOperations(filter: { documentIdOrSlug: "<id>", scopes: ["document"] })` with `action { context { signer { user { address } app { key } } } }`. Pass: `user.address` is the bot's wallet and `app.key` is the DID from step 3.

7. Stop the Switchboard with Ctrl-C and delete `~/q20-bot` unless you keep it as the bot's identity.
