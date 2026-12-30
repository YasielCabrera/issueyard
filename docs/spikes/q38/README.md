# Q38: which settings and document policies make the role model of 04 hold end to end?

**Result on 6.3.0-dev.17: partly holds.** One combination makes every role rule of [04](../../specs/04-identity-and-access.md#role-rules) hold on the sync path, in Connect-style reactors and on the Switchboard, online and offline: `DEFAULT_PROTECTION` off with every drive protected explicitly, every document born with its policy and then adopted by the owner's bot, and a bots roster in place of the bot's address. A solo workspace built that way was shared, and moved to a hosted owner with its own bot, without rewriting any document but the five rosters. Two things break the model and no setting fixes them: the reactor subgraph's own write mutations (`execute`, `deleteDocument`) let any caller with table WRITE, a guest included, have the bot sign any operation, and a policy that came from a document's initial state loses its group grants, differently on each peer, at the first later change unless the bot adopts the document first. Run on 2026-12-01.

## Question

Q2, Q3 and Q20 each answered a narrow question, and together they showed that 04 and [14 §3](../../specs/14-security.md#3-settings-per-shape) don't work as written. Q38 asks which Switchboard settings and which document policies make the role model of 04 hold end to end, and what a solo workspace must carry from its first day so it can be shared later. It passes when each of these holds as its own observation, on the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/):

1. The bot creates a workspace whose drive, rosters and documents are never open at a moment a peer could see.
2. A member creates a document from a Connect-style peer, online and offline, and it reaches the owner with its content and its policy; the bot can still write to it.
3. Members edit, guests only comment, admins run an admin-only operation members can't, outsiders get nothing, and a forged or raw client changes nothing on an enforcing peer.
4. A member is added later and gets everything; a removed member's later edits are denied; a role change takes effect.
5. A restricted project's drive is read only by its roster.
6. A workspace created on a solo desktop is shared, and moved to a cloud home, without rewriting documents.
7. A list of every case where a peer silently diverges or holds less than it thinks.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q38), where they still live.

```sh
pnpm spike:q38
```

It takes about four minutes, runs the three parts below one after the other, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q38/last-run.json). Addresses are stable; document ids and app keys change on every run. `Q38_ONLY=recipe|alternative|solo` runs one part and writes `last-run-<part>.json`.

## Setup

Every caller uses a real bearer token from the [Renown double](../../../tests/harness/renown/), which replaces only the remote Renown service. Every reactor runs the four flags `documentDecisions`, `authEnforcement`, `authGroups` and `authConditions` on, read from `powerhouse.config.json`, except where a peer is labelled flags-off. Peers are reactors built as Connect builds its own ([two-reactor harness](../../../tests/harness/two-reactors/README.md)), syncing through the `gql` channel. Not set to 14 §3's values, because the harness doesn't set them: `DOCUMENT_MODEL_SUBGRAPHS_ENABLED` and `INSPECTION_ENABLED` stay on, and `mcp` and `workflows` are off.

| Part               | Switchboard settings (`auth`)                                                                                                                                                 | `ADMINS`                             | Bot                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------- |
| A, the recipe      | `enabled`, `resolveIdentity`, `documentPermissions.enabled`, `requireAuthenticatedCaller` on; **`defaultProtection` off**; every drive protected with `setDocumentProtection` | one operator, who writes no document | `q38-bot`                                                                 |
| B, the alternative | the same with **`defaultProtection` on** (14 §3 as written); documents created through a bot mutation ([`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q38/subgraph.ts))                                          | one operator                         | `q38-bot`                                                                 |
| C1, solo desktop   | the same with `defaultProtection` on                                                                                                                                          | the solo user, `q38-solo`            | signed in as `q38-solo`: the bot's address is the user's, as on a desktop |
| C2, hosted owner   | as part A                                                                                                                                                                     | one operator                         | `q38-hosted-bot`                                                          |

Identities, none in `ADMINS` except where the table says: Olivia (owner), Adam (admin), Mia (member), Gus (guest), Rita (member, on a reactor with the four flags off), Rex (member, then guest, then removed), Nina (added later, then removed), Otto (outsider, no table grant), Friend (shared with later in part C).

The throwaway model's operations stand for the classes in 04's template:

| Operation                      | Stands for                                        | Who may run it    |
| ------------------------------ | ------------------------------------------------- | ----------------- |
| `ADD_ITEM`                     | a comment, reaction or watch                      | guests and up     |
| `INCREMENT`, `SET_TEXT`        | a field edit                                      | members and up    |
| `RENAME_ITEM`                  | `REDACT_COMMENT` and the configuration operations | admins and owners |
| `SET_BOT_ADDRESS`, `BOT_STAMP` | the system operations                             | the bot           |

### The policies

[`lib.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q38/lib.ts) holds the templates and `createWorkspace` and `createProject` as the bot runs them.

| Document                            | Policy                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Issue-like document                 | read: the four role rosters and the bots roster. Execute: guests `ADD_ITEM`; members the field edits and `ADD_ITEM`; admins and owners those plus `RENAME_ITEM`; the bots roster everything. One address grant: the founding bot's address executes on `auth`. No grant lets an owner or admin change the policy. |
| Workspace or project drive          | read: the role rosters and the bots roster. Execute: members, admins and owners `ADD_FILE`, `ADD_FOLDER` on `global` and `ADD_RELATIONSHIP` on `document`; the bots roster everything; the founding bot's address everything.                                                                                     |
| Roster (`powerhouse/reactor-group`) | read: `anyone`; execute: the bot's address. A group's policy can't name a group (`GroupPrincipalNotAllowedError`), so "every roster reads" can only be `anyone`, bounded by the drive gate.                                                                                                                       |
| Restricted project's document       | read and member-level execute: the project roster; `RENAME_ITEM`: the workspace's admins roster; everything: the bots roster.                                                                                                                                                                                     |

Two rules of the installed source shape these, and the run agrees with both:

- A policy with no `creator` must keep an address or `anyone` grant that executes on `auth`; a group grant doesn't count (`administrationReachable` in `@powerhousedao/shared`). Hence the founding bot's address grant.
- The bot must execute on a drive before the bots roster exists, because it adds the rosters to the drive. Hence the address grant on drives.

`createWorkspace`, in this order:

1. Build the drive, the five rosters (owners, admins, members, guests, bots) and the first documents in memory, so each policy can name the rosters' ids.
2. Protect the drive's id in the tables (`setDocumentProtection`) before the drive exists.
3. Store the drive, then each roster and document with `drives.addFile`, each with its policy in its initial state. The drive model's `createState` drops `initialState.auth`, so the policy is set on the drafted drive's `state.auth`, which the creating `UPGRADE_DOCUMENT` carries.
4. Fill the rosters (`ADD_MEMBER`, the bot).
5. **Adopt** the drive and each document: the bot sends every grant that names a group again, unchanged, with `SET_GRANT` (observation 2 says why).
6. Grant WRITE on the drive in the tables to every roster address, last.

`createProject` with `restricted: true` does the same for its own drive and project roster.

## Observed

### 1. Workspace creation by the bot: holds

After every step Otto, authenticated with no grant, read the drive over GraphQL. Before the drive existed and after each step he got `Forbidden: insufficient permissions` or `… to read this document`. Every document's creating `UPGRADE_DOCUMENT` carries its policy, so no `auth` scope was ever uninitialized: the rosters have no `auth` operation at all, and the drive and documents have only the bot's adoption `SET_GRANT`s. Otto's peer could not attach the drive (`Forbidden: insufficient permissions to read this document`).

With `defaultProtection` off, a document outside every drive has no table row protecting it. Two orphans the bot created showed what then decides:

- With a policy, Otto read only the `auth` and `document` scopes; `global` came back `null`.
- Without one, he read every scope.

So under these settings the in-document policy is the second line for any document the drive gate doesn't cover, and every document must have one.

### 2. A member creates a document: holds, with adoption

| Case                                                                        | Observed                                                                                                                                      |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Mia creates M1 online with the template in its initial state, then edits it | Stored on the Switchboard and on every peer, with content and policy. Mia's side `SYNCED`.                                                    |
| Mia creates M2 offline and edits it                                         | Not on the Switchboard while she was offline; after she reconnected, on every side with counter 7.                                            |
| Otto reads M1 over GraphQL                                                  | Refused: M1 inherits the drive's table protection once linked.                                                                                |
| Gus (guest) creates a document from his Connect                             | Refused at dispatch on his own reactor: `may not execute ADD_RELATIONSHIP in scope "document"` of the drive. Nothing reached the Switchboard. |

**Who may write the policy of a member's document.** The template carries no `creator`, so the member's key gets no rights over `auth`. Mia's `SET_GRANT` on M1 was refused at dispatch, and so was Adam's (no grant lets admins write policies). The bot's applied, through its address grant. The bot's `INCREMENT`, `SET_BOT_ADDRESS` and `BOT_STAMP` on M1 applied on every side, through the bots roster, and Mia's later edit too: counter 1105 everywhere.

**Why adoption.** U1, created by Mia like M1 but never adopted, then got one unrelated `SET_GRANT` from the bot, then an `INCREMENT 100` from the bot and an `INCREMENT 10000` from Mia:

| Side        | Counter | Stored as denied |
| ----------- | ------- | ---------------- |
| Switchboard | 100     | Mia's            |
| Olivia      | 0       | both             |
| Mia         | 10000   | the bot's        |
| Gus         | 0       | both             |

Every side reports `SYNCED`. The source explains it: the groups a decision reads come from the folded grant list while the `auth` scope has no operation, and from the group ids that `auth` operations name once it has one (`groupsProjection`, `query` against `queryOverHistory`, in `@powerhousedao/reactor`). A policy from the initial state names its groups in no operation, so the first `SET_GRANT` that doesn't name them drops every group grant, and each reactor applies that at a different moment. Re-sending each group grant first (adoption) fixes it: M1, adopted, then took the bot's `SET_GRANT` and the writes above with counter 1105 on every side. I1, a control the bot created without a policy and then initialized with an `INITIALIZE_AUTH` operation, took the same `SET_GRANT` and the same two writes as U1 and ended at 10100 on every side, nothing denied. A member can't use `INITIALIZE_AUTH` on her own document without becoming its `creator` (below).

**A member's client chooses the policy.** Mia's Connect created M3 with an initial state naming her own key as `creator` and letting `anyone` execute. Every side stored it. Gus then ran a field edit and `RENAME_ITEM` on M3, both applied everywhere; the bot's write applied; Mia's later `SET_GRANT` applied (a creator may always execute on `auth`, `evaluate` in `@powerhousedao/shared`); Adam's was refused. Nothing on any peer flags it.

### 3. Roles: hold on the sync path; the reactor subgraph's own mutations bypass them

On T1, a document the bot created:

| Write                                                                                                 | Outcome                                                                                                                        |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Mia (member) `INCREMENT`                                                                              | applied everywhere                                                                                                             |
| Gus (guest) `ADD_ITEM`                                                                                | applied everywhere                                                                                                             |
| Gus `INCREMENT`                                                                                       | refused at dispatch on his reactor: `may not execute INCREMENT in scope "global"`                                              |
| Adam (admin) `RENAME_ITEM`                                                                            | applied everywhere                                                                                                             |
| Mia `RENAME_ITEM`, Mia `BOT_STAMP`                                                                    | refused at dispatch                                                                                                            |
| The bot `BOT_STAMP`                                                                                   | applied everywhere                                                                                                             |
| Rita, a member on a flags-off reactor, `INCREMENT`                                                    | refused at dispatch on her own reactor                                                                                         |
| Rita's key claiming Adam's address, `RENAME_ITEM`                                                     | applied on the forging reactor, never stored on the Switchboard; the forger reports `SYNCED` with no dead letter               |
| Otto, attaching the drive or reading over GraphQL                                                     | refused                                                                                                                        |
| Otto, `execute` over `/graphql/r`                                                                     | refused: `insufficient permissions to execute operation "INCREMENT"`                                                           |
| **Gus, `execute` over `/graphql/r` with an unsigned `RENAME_ITEM`, and with an unsigned `BOT_STAMP`** | **both accepted and applied, stored signed by the bot's address and key (`app.name` `switchboard`), and synced to every peer** |
| **Gus, `execute` over `/graphql/r` with an unsigned `ADD_MEMBER` of Otto on the owners roster**       | **accepted: Otto is in the owners roster, signed by the bot**                                                                  |
| **Gus, `deleteDocument` over `/graphql/r` on M2**                                                     | **accepted, `DELETE_DOCUMENT` signed by the bot**                                                                              |

`evaluateActions` asked with each caller's token predicted the dispatch outcomes: Gus allowed `ADD_ITEM` and denied `INCREMENT` and `RENAME_ITEM`; Mia allowed the first two.

The bypass is in the installed source: the reactor subgraph's `execute`, `executeAsync`, `executeBatch`, `createDocument` and `deleteDocument` check only the permission tables (`assertCanWrite`, `canMutate`), then write through the Switchboard's shared write client, which signs every unsigned action as the Switchboard (`execute` and `toSubmittableActions` in `@powerhousedao/reactor-api`). The document's policy then evaluates the bot, which may do everything. The docs say as much ("Switchboard signs an action that arrives without a signature", 12-switchboard-api/06) without saying that it defeats the policy. Every caller the drive gate admits with WRITE has this route, and every roster holds WRITE because guests must push comments. Neither the tables nor the settings can close it: an operation restriction in the tables (`grantOperationPermission`) is per document and also gates the same member's sync pushes. Whether a Switchboard plugin's `onHttpMounting` hook can refuse these mutations before the router was not tried.

The flags-off reactor refuses its own member's write because the executor checks a policy without groups when `authEnforcement` is off (source: `decide(document.state.auth, subject, …)` with no groups map), and its reads withhold the `global` scope of every document whose read grant names a group: Rita's T1 had no `global` state. A flags-off Connect can neither read nor write a workspace under these policies. Q2's flags-off peer stored its write; whether its copy held the policy at that moment wasn't recorded.

### 4. Membership changes: hold

| Change                                                                   | Observed                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nina added: `ADD_MEMBER` (bot) and WRITE on the drive                    | Her new peer received T1, M1 and M2 with content and policies, M1 at the Switchboard's counter 1105; her edit applied everywhere. (In an earlier run her copy of M1 stored the bot's three operations first as denied and then applied them again on reorder, ending at the same counter.)                |
| Rex moved from members to guests: `REMOVE_MEMBER` and `ADD_MEMBER` (bot) | His `INCREMENT` was then refused at dispatch; his `ADD_ITEM` applied.                                                                                                                                                                                                                                     |
| Rex removed from the guests roster while offline, the table later        | His offline `ADD_ITEM` applied on his reactor. After he reconnected the Switchboard stored it with `deniedReason: "no grant permits this operation"`, and his own copy stores it denied too (read below as Olivia's subject). Both `SYNCED`.                                                              |
| Then Rex's table row revoked                                             | His next `ADD_ITEM` refused at dispatch; GraphQL reads refused; Mia's later `INCREMENT 1000` never reached him. His reactor's reads now withhold T1's and M1's `global` scope from him, but the operations are still on his device: the same reactor read as Olivia's subject returned T1 with counter 3. |
| Nina removed from the roster and the table while offline                 | Her device never learned of it. Her offline `INCREMENT 50000` was refused by the Switchboard's gate (`Forbidden: … "INCREMENT"`), went to her dead letter, and her T1 shows `ERROR`. She keeps reading T1 in full, counter 51003 against the Switchboard's 1003.                                          |

So a removed member keeps what their device holds. If the roster change reaches the device before the table row goes, their own reactor stops serving it to them; if not, they read it until their Connect deletes the replica, as 04 "Removing a member" step 3 already says.

### 5. A restricted project: holds

`createRestrictedProject` with Olivia and Adam in the project roster. Adam attached the project drive, received its document, edited it and ran `RENAME_ITEM` there through the workspace admins roster. Mia attached the workspace drive but was refused the project drive (`Forbidden: … read this document`) and both GraphQL reads. Her reactor holds neither the project roster nor its document. The GraphQL bypass of observation 3 doesn't reach here: Mia has no table row on the project drive.

### 6. Solo first, shared later: holds, with a bots roster from day one

Part C1 ran the desktop settings with `defaultProtection` on and the solo user as `ADMINS`; the desktop bot signed in as the user, so its address is the user's (checked: `desktopBotAddressIsTheUser: true`). The bot ran the same `createWorkspace`, and the user's Connect created S1 with the template and C1, a control whose policy names the bot by address only.

- **Shared on the desktop.** One `ADD_MEMBER` and one table row admitted Friend. He received S1 and T1 with content and edited S1. No document changed. His Connect's new document was refused (`Forbidden: … "CREATE_DOCUMENT"`, dead letter, `ERROR`), because the desktop runs `defaultProtection` on.
- **Moved to a hosted owner** with its own bot address and `defaultProtection` off. Before the move the desktop bot made one `ADD_MEMBER` of the hosted bot to the bots roster, and one `SET_GRANT` on each of the five rosters' own policies, because a roster's policy can only name addresses. No other document changed. The hosted Switchboard's own sync remotes send no bearer token (source: the Switchboard builds its reactor with no JWT handler; only its attachment client has one), so it can't pull from an authenticating desktop. The user's Connect carried the drive instead: a second remote for the same drive, on the hosted Switchboard. The hosted Switchboard then held every document.
- On the hosted owner, its bot's `INCREMENT`, `SET_BOT_ADDRESS` and `BOT_STAMP` on S1 applied, and so did its `ADD_MEMBER` on the members roster. Its `INCREMENT` on C1 was refused: a policy naming the bot by address would need a `SET_GRANT` on every such document.
- Friend, admitted on the hosted owner, edited S1 and created a document there. Desktop, hosted owner, the user's Connect and Friend all ended with S1 at counter 1101 and Friend's document present, with the desktop on `defaultProtection` on and the hosted owner off.

So `defaultProtection` can differ between a desktop and a hosted owner of the same drive. It changes no replay, only what a Switchboard serves of an uninitialized policy and whom its tables admit, and no document here has an uninitialized policy. What a solo workspace must carry from its first day is the bots roster and policies that name rosters, never a bot address beyond the one `auth` grant.

### 7. What nothing in the platform reports

Each of these ends with every side reporting `SYNCED` and no dead letter, unless the line says otherwise.

1. **A policy from the initial state changed before adoption.** Each peer resolves the document's group grants differently; four sides held three different states of U1.
2. **A forged signer.** The Switchboard refuses it on load; the forging reactor keeps it.
3. **A member's chosen policy.** A document whose policy isn't the template, or names a `creator`, is stored everywhere; its creator can rewrite its policy forever.
4. **Bot-signed writes from `/graphql/r`.** A guest's write, deletion or roster change is attributed to the bot, so the consumer check on the bot's app key (14 §4) accepts it too.
5. **A denial after sync.** Rex's operation is stored with `deniedReason` on every side; his write handle had reported `applied`.
6. **A flags-off peer.** It refuses its user's writes and withholds every group-granted document from its user, while syncing.
7. **A removed member's device.** It keeps the documents; it shows `ERROR` only once it pushes something.
8. **`defaultProtection` on (part B).** Once a member's create is refused (`ERROR` on that document), her edit to a document the bot created afterwards stayed on her reactor: she reports `SYNCED`, the Switchboard `OUTGOING`, and no other peer received it. Her edits to documents that existed before still synced. Reproduced in isolation; not seen with `defaultProtection` off.
9. **Withheld content.** With `defaultProtection` on, a document with no policy reaches members as header only (Q3); with it off, a document whose policy doesn't grant a peer read reaches it the same way.

### Part B: 14 §3 as written, with creation by a bot mutation

With `defaultProtection` on and every document born with its policy and adopted, content reached members in full (T1, which the bot had incremented to 3 before they attached, arrived at 3 on Mia and Gus): the withholding Q3 saw comes only from uninitialized policies. Mia's Connect still couldn't create a document (`FORBIDDEN` on `CREATE_DOCUMENT`, dead letter, `ERROR`). The mutation `q38CreateDocument`, which checks table WRITE on the drive and the caller's roster, stored the document with the template for Mia and refused Gus (`Only members create documents`). It needs the owner reachable: with her link down, Mia's call failed (`fetch failed`). Mia's edit to the document the mutation created is the case in observation 7.8. The guest's `/graphql/r` `execute` bypass is the same as in part A.

### Where each fact comes from

- From the docs: the settings and policies, the write path and job stages, that Switchboard signs unsigned actions, the plugin hooks.
- From the installed source: the creator rule and `administrationReachable`; the group-reference split in `groupsProjection`; the drive model's `createState`; the flags-off executor check; `execute` and `deleteDocument` in the reactor subgraph; the Switchboard's sync remotes having no JWT handler.
- From the run: everything in the tables and lists above.

## Decision

The release-shape decision is the product owner's, in [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships). The recipe that held:

|                                                                                                           | Desktop (solo or replica)                                                                                                                                                           | Hosted owner                                                                                                                          |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `REQUIRE_AUTHENTICATED_CALLER` | on                                                                                                                                                                                  | on                                                                                                                                    |
| `DEFAULT_PROTECTION`                                                                                      | off, as hosted, so the desktop needs no second rule set; on also worked, because only its admin calls it                                                                            | **off**; `createWorkspace` and `createProject` protect each drive's id before it exists, and the home drive is protected the same way |
| `ADMINS`                                                                                                  | the user                                                                                                                                                                            | operators                                                                                                                             |
| The four flags                                                                                            | on                                                                                                                                                                                  | on                                                                                                                                    |
| `/graphql/r` write mutations                                                                              | only the user calls them                                                                                                                                                            | **must be refused to every caller but `ADMINS`; no setting does it (not shown)**                                                      |
| What `createWorkspace` writes                                                                             | the drive, five rosters (owners, admins, members, guests, **bots**), the workspace document, each born with its policy; the bot adopts the drive and each document; table rows last | same                                                                                                                                  |
| What `createProject` writes (restricted)                                                                  | its own protected drive and project roster, its documents with the restricted policy, adopted                                                                                       | same                                                                                                                                  |
| What every document carries from birth                                                                    | the template in its initial state, naming the rosters by id and the bot only through the bots roster, plus one `auth` grant to the founding bot's address; no `creator`             | same                                                                                                                                  |
| What the bot does on arrival                                                                              | adopts every document a member created (a processor) and flags any whose policy isn't the template                                                                                  | same                                                                                                                                  |
| Moving to a cloud home                                                                                    | `ADD_MEMBER` of the new bot to the bots roster, and `SET_GRANT` on the five roster policies; no other document                                                                      | —                                                                                                                                     |
| What stays unenforced                                                                                     | `/graphql/r` writes until closed; a member's chosen policy on a document she creates (detected, not prevented); a removed member's device copy; flags-off or older peers            | same                                                                                                                                  |

What changes from the specs:

- `DEFAULT_PROTECTION` is off on the hosted shape, with explicit protection per drive. With it on, a member's Connect can't create a document, and a refused create silently stalls that member's later edits.
- New documents don't inherit a drive policy (Q2); the creating client writes the template, and the owner's bot adopts the document.
- The bot is a roster, not an address, in every document policy.
- Owners and admins don't write policies; only the bot does, so adoption always comes first.
- Rosters are readable by `anyone`, because a roster's policy can't name a roster.

## What ships under each outcome

Mapped onto the rows of [13 "Spike outcomes and what ships"](../../specs/13-open-questions.md#spike-outcomes-and-what-ships):

- **Q2, Q3, Q18, Q20, Q26 and Q27 all pass.** Q2, Q3 and Q20 now hold together, under the recipe, except for the `/graphql/r` bypass. Q26 and Q27 were not run here, although part C showed a Connect carrying a drive to a second Switchboard. With the bypass closed, this row ships: roles enforced by grants, guests, restricted projects. Until it is closed, any member or guest can write anything, delete anything and add anyone to any roster of a workspace drive, signed as the bot. That is weaker than trusted-team mode, so guests can't ship. Restricted projects hold either way, because the bypass needs a table row on the project drive.
- **Q2, Q3 or Q20 fails (trusted-team mode).** The same findings make its text wrong in four places:
  1. With the flags off, the executor still checks any policy a document carries, without groups, so trusted-team documents must carry no policy at all, or a member's Connect refuses its own writes.
  2. Member creation needs `DEFAULT_PROTECTION` off with explicit protection per drive, or creation through a bot mutation, in this mode too (Q3).
  3. The `/graphql/r` bypass defeats what it says still holds: a bot-only operation, a delete or a roster change sent through `execute` or `deleteDocument` is signed by the bot, so the app-key check, the `deleteDocument` rule and "roster sync applies only roster operations the bot signed" all accept it. A member can admit anyone.
  4. So trusted-team mode needs the bypass closed too. It doesn't avoid this decision.
- **Q26 or Q27 fails.** Unchanged by this spike.

## Not shown

- Closing the `/graphql/r` write mutations: no setting does it; a Switchboard plugin, a proxy in front of the hosted Switchboard, or a Powerhouse change that signs unsigned actions as the caller or refuses them was not tried.
- A raw client that skips its own reactor's check. Rita's flags-off reactor refuses at dispatch, and a client that signs and pushes operations itself was not built. The Switchboard's handling of a denied operation that arrives by sync is shown by Rex's offline write and by Q2.
- `powerhouse/reactor-drive`: the run uses the default drive type, as Q29 is open; a reactor-drive's `addFile` takes another path (`strategyFor` in the reactor client).
- The roster sync job, the adoption processor and the template check are run as direct calls, not as the processors they would be.
- A desktop exposing its Switchboard to a Friend's Connect is a test convenience; in the product sharing goes through the cloud home.
