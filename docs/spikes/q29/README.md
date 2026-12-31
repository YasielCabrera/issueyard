# Q29: can a mutation create a `powerhouse/reactor-drive` that Connect attaches at runtime?

**Result on 6.3.0-dev.17: passes, but not through the documented call.** `write.drives.create` always creates a `powerhouse/document-drive` and ignores `slug`. A mutation that builds the drive with `read.newDocument("powerhouse/reactor-drive")` and stores it with `write.create` gets a `powerhouse/reactor-drive` with its slug, name and `preferredEditor`. Connect, already running, attached that drive with `addRemoteDrive`, created a document in it, and the document and its file node reached the Switchboard. Neither side restarted. That held with auth off and under the Switchboard settings of 14 §3. Connect can't list a reactor-drive's nodes, though (`read.drives.listNodes` throws). A drive created at runtime survives a restart and is served at `/d/<id or slug>`, but never appears in the Switchboard's `drives` output, which lists declared drives only. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q29, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): a subgraph mutation creates a `powerhouse/reactor-drive` with `write.drives.create`. Connect attaches it with `addRemoteDrive` and creates a document in it. Passes when the drive has the requested type and Connect syncs it without a restart. The result also records whether a drive created at runtime appears in the Switchboard's `drives` output after a restart, which the desktop host's `$map` reads.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29), where they still live.

```sh
pnpm spike:q29
```

It takes about five minutes, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/last-run.json). It uses ports 37291 (Connect) and 37292 (the runner); the in-process Switchboards take OS-picked ports. `Q29_PARTS=enforced,worker,inprocess,runner` (the default) chooses the parts while iterating.

## Setup

- [`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/subgraph.ts), loaded as a package with the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/). Each mutation checks the caller with `assertCanCreate` or `assertCanWrite` first:
  - `q29CreateDrive(name, slug)`: `request.clients.write.drives.create({ global: { name }, slug, preferredEditor })`, the documented call.
  - `q29CreateReactorDrive(name, slug)`: `read.newDocument("powerhouse/reactor-drive", { initialState })`, sets the header's slug, name and `preferredEditor`, then `write.create`. This is what `ReactorDriveClient.create` in `@powerhousedao/reactor-drive` does, through the public client.
  - `q29AddFile(driveId, type, name)`: `write.drives.addFile`, then `read.drives.listNodes`.
- **Part 1, the Switchboard under 14 §3**: the in-process [harness](../../../tests/harness/switchboard/) with `auth.enabled`, `resolveIdentity`, `documentPermissions`, `defaultProtection`, `requireAuthenticatedCaller`, one operator in `ADMINS`, the four flags on, signed in as `q29-bot` ([Q2's settings](../q02/README.md#setup)).
  - Callers: the operator, Alice (signed in, outside `ADMINS`, no grant), and an anonymous caller.
  - A document goes into each drive from `q29AddFile` and from a peer built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/)), signed in as the operator. The peer registers `powerhouse/reactor-drive` and `powerhouse/reactor-group`, which Connect gets from `@powerhousedao/powerhouse-vetra-packages`.
  - The Switchboard then stops and starts again on the same store.
- **Part 2, Connect in a browser**: `ph run connect dev`'s own runner on a host defined in [`connect/start.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/connect/start.ts), with [`connect/`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/connect) as its project (only the throwaway model) and no default drive, in Playwright's headless Chromium.
  - Connect boots first. The mutation then creates one drive of each kind, and the page calls Connect's own `addRemoteDrive(url, undefined, { awaitInitialSync: true })` and `addDocument(driveId, name, type)` ([`connect/routes/q29.js`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/connect/routes/q29.js)).
  - Connect signs in the way Renown's redirect sign-in ends: the [Renown double](../../../tests/harness/renown/) issues the credential that binds Connect's own app key (`window.ph.renown.did`) to the user's wallet, and the page calls `renown.login(did)`, the call Connect makes with the `?user=` it gets back.
  - Three runs:
    1. Worker backend, Switchboard auth off.
    2. In-process backend, auth off, Connect signed in as `q29-connect-user`.
    3. In-process backend, under 14 §3, Connect and the mutation as the operator.
- **Part 3, the `drives` output**: `ph run switchboard`'s runner (`@powerhousedao/ph-cli/runners/switchboard`) on a host shaped like [`hosts/switchboard/host.js`](../../../hosts/switchboard/host.js): one declared drive, `system`, no plugins, auth and flags off, PGlite in a fresh project folder. [`runner-outputs.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q29/runner-outputs.ts) creates a `powerhouse/reactor-drive` over GraphQL (`createEmptyDocument`), stops the runner, starts it on the same store, and reads `outputs.drives` both times.

## Observed

### The drive type

| Path                           | Stored type                 | Slug                           | `global.name` / header name |
| ------------------------------ | --------------------------- | ------------------------------ | --------------------------- |
| `write.drives.create`          | `powerhouse/document-drive` | the drive's id; `slug` ignored | set / empty                 |
| `newDocument` + `write.create` | `powerhouse/reactor-drive`  | as requested                   | set / set                   |

- Source agrees: `DriveWriteClient.create` in `@powerhousedao/reactor` builds the document with `createEmptyDocument(driveDocumentModelModule, …)` and passes neither `input.id` nor `input.slug`. `DriveInput` has no type field. The Switchboard registers the reactor-drive write strategy (`withDriveWriteStrategy(REACTOR_DRIVE_DOCUMENT_TYPE, …)`), so `write.drives.addFile` on a reactor-drive takes the reactor-drive path.
- `preferredEditor` is kept by both paths.

### Callers under 14 §3

- The operator and Alice both created both kinds of drive: `assertCanCreate` admits any authenticated caller. The anonymous caller got `401 Authentication required` from `requireAuthenticatedCaller`.
- `q29AddFile` added a document and its file node to each drive.
- The Connect-style peer attached both drives and added a document to each. Both reached the Switchboard. On the reactor-drive, the peer's `read.drives.listNodes` threw `allNodes is not iterable`, as Connect's does.

### Connect

| Run                         | Drive          | `addRemoteDrive`               | `addDocument` | Document and node on the Switchboard | Connect's `listNodes`      |
| --------------------------- | -------------- | ------------------------------ | ------------- | ------------------------------------ | -------------------------- |
| Worker backend              | —              | Connect didn't boot            | —             | —                                    | —                          |
| In-process, auth off        | document-drive | ok, type kept                  | ok            | yes                                  | lists the node             |
| In-process, auth off        | reactor-drive  | ok, `powerhouse/reactor-drive` | ok            | yes                                  | `allNodes is not iterable` |
| In-process, 14 §3, operator | document-drive | ok                             | ok            | yes                                  | lists the node             |
| In-process, 14 §3, operator | reactor-drive  | ok, `powerhouse/reactor-drive` | ok            | yes                                  | `allNodes is not iterable` |

- **Worker backend**: the dev runner serves no worker bundle for a project outside the repository root, and Connect stops on "reactorWorker is enabled but this deployment serves no reactor worker bundle (`__reactor_worker__/`); rebuild with ph connect build or open with ?reactorWorker=false". Q18 met the same. The in-process backend runs the same Connect code with the reactor on the page. The built connect host under `tests/e2e/` serves the worker, but it loads the project's package, which has no model to create a document of, and its routes folder belongs to another lane. So the worker backend's sync of a runtime drive is not shown.
- **An unsigned Connect can't write.** A first run without the sign-in step attached both drives and created both documents locally. The Switchboard refused every operation on load with `SIGNER_UNAUTHORIZED` (no credential binds the page's app key to an address), and Connect's outbox kept them. That is the rule Q18 found, not a drive problem. With the sign-in step, everything synced.
- **Connect's drive reads on a reactor-drive fail.** `read.drives.listNodes` throws `TypeError: allNodes is not iterable` in Connect and in the Connect-style peer. The likely cause, from source: the reactor client's default node source reads `state.global.nodes` from the drive document, which a reactor-drive doesn't have, and only the Switchboard registers a reactor-drive node source (`withDriveNodeSource`). Writes work: the file node exists on the Switchboard, whose `listNodes` returns it. Whether Connect's drive explorer and `useDriveNodes` fail the same way wasn't checked.

### After a restart, and the `drives` output

- Both runtime drives survived the in-process restart with their type, slug and nodes. `find({ type: "powerhouse/reactor-drive" })` returns them, and `GET /d/<id>` answers `200` with the drive's info.
- The runner's `outputs.drives` held only `system` at the first start and after the restart. The runtime drive is served after the restart (`/d/<id>` answers `200`) but is not in the output. Source agrees: `@powerhousedao/ph-run`'s Switchboard runner builds `drives` from the host's declared drives, the plugins' drives, the default drive and the workflows drive, and never reads the store.

## Decision

- **Workspace drives can be `powerhouse/reactor-drive`, created at runtime by a mutation**, but only through `newDocument("powerhouse/reactor-drive")` and `write.create`, not `write.drives.create`. [02 "Creating workspaces and projects"](../../specs/02-architecture.md#creating-workspaces-and-projects) step 3 names `write.drives.create`; the lead should change that step to this call. The "If no" fallback of 13 isn't taken, so 02's "Drives" section stays as written.
- **Connect can't read a reactor-drive's nodes on 6.3.0-dev.17.** Issueyard doesn't depend on folder layout (02 "Drives"), and lists come from the index. A drive app that shows a reactor-drive's files must read them from the Switchboard (the `reactor-drive` subgraph or the index), not from Connect's drive hooks. Q24 should be measured on a reactor-drive and check this again.
- **The desktop host's `$map` never sees runtime drives.** Connect must attach each workspace drive itself with `addRemoteDrive` after `createWorkspace` returns, and again at every start, from the account document's memberships. It can't rely on the host's `drives` output.
- Every Connect that writes must be signed in. A signed-out Connect's operations stay in its outbox.
