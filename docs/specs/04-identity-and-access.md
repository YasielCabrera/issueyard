# Identity and access

This spec covers how people and agents sign in, how they are identified on every change, how accounts, devices, invitations and workspace membership work step by step, how workspace roles and project restriction work, and what Powerhouse enforces versus what Issueyard builds.

The flows below name who acts, which mutation or operation runs, and on which Switchboard. Mutation signatures, results and errors are in [18](18-index-api.md#administrative-mutations); where each call is routed is in [18](18-index-api.md#endpoint-routing).

## Sign-in

Issueyard signs people in with Renown, using an Ethereum wallet (D26). Connect redirects to Renown at `connect.renown.url`, the user connects a wallet there and signs the credential, and Renown returns to Connect. This is Connect's default sign-in, and nothing has to be registered for it: no adapter and no app id of ours. Whether the redirect completes inside the desktop window is Q33.

Sign-in with email or Google, and sign-in without leaving the page, are [Later](#later). Both use Renown's in-page adapters, which need ids of ours: a Privy app id for email and Google, a WalletConnect project id for wallets.

After sign-in, the Connect app key (`did:key`) holds a Renown credential that delegates it to act for the user's address. Only the person's wallet can sign a credential, and Renown has no refresh token, so Connect can't renew one on its own. Renown signs for 7 days unless the page's URL names `expiresInDays`, at most 365. Issueyard keeps the 7 days in a browser and on the desktop, so a person signs in again every week: a lost computer or app key stops working sooner than with a longer credential.

While online, from a day before expiry, the UI asks Renown for the key's current credential and adopts it when it lasts longer. When Renown has nothing newer, a banner says when the sign-in expires and offers **Sign in again**. Renown's page signs nothing new while the key still holds a valid credential (read from the deployed page on 2026-12-16): it finishes with the one it has, whatever `expiresInDays` asks. The banner then says that Renown can't extend the sign-in yet. The person can dismiss the banner before the expiry, which leaves the notice in the account menu until the credential changes or expires. [Offline and credential expiry](#offline-and-credential-expiry) covers a device that is offline when the credential runs out.

The session ends when the credential runs out, when the Switchboard refuses the signed-in user's token, or when the person signs out. The login page then takes the app's place at once, whatever page is open ([12](12-design-system.md#512-login-page)), and it is the first screen when the app starts with an ended session. Signing in there gets a new credential and opens the same page, since the URL never changed.

- **The last account.** Each browser profile keeps one record of the account last signed in (`issueyard:last-account`, `ui/lib/last-account.ts`): address, name, the workspace last open, the expiry, and whether the person signed out. Renown clears its stored user for an expiry, a sign-out and a revocation alike, so the login page takes the reason from this record. A revoked credential reads as signed out. A browser that has neither this record nor a last workspace gets the first run.
- **Unsaved work.** After an expiry the app stays mounted behind the login page, hidden and with its effects stopped. A desktop sign-in doesn't reload the window, so an open dialog or a half-typed text is there again. A browser leaves for Renown and loads the page again, so only what the app stores as a draft survives: comments and the new-issue dialog. After a sign-out nothing of the app stays mounted.
- **Other tabs.** The tabs of a browser share one sign-in. A sign-in in one tab opens the app again in the others, with what they had open, and a sign-out in one signs out all of them.
- **Another account.** When another address signs in on the login page, the record is dropped and the [first run](#first-run) decides what that account may do here.

The chain id is fixed to `1` for every deployment. The same wallet on another chain would be a different user.

### Home and the credential source

An account's **home** is the Switchboard that holds its account registry ([02](02-architecture.md#the-account-registry)). The user chooses it at first run: the desktop's own Switchboard, or a hosted Switchboard whose URL the user types. The cloud home is self-hosted (P34), so no build ships a prefilled home URL.

A node accepts a signer only when it can read the Renown credential that binds the signer's app key to its address. Every node that verifies the same signer must read the same credential, so the credential source is fixed per fleet, not per device. In v1 it is Renown itself: every node reads credentials from Renown at `connect.renown.url`. On a desktop, both members read them through the local Switchboard's Renown read model, which asks that same Renown and keeps what it verified ([Offline and credential expiry](#offline-and-credential-expiry)), so the source is still Renown. Home therefore means only where the account registry lives, and Connect keeps the home URL as an app setting on the device.

Storing credentials through the home Switchboard comes with in-page sign-in, which is Later. The desktop sets `connect.renown.switchboardUrl` to its read model, but sign-in stays the redirect: Connect signs in without a redirect only when `connect.renown.adapters` names a wallet adapter, and the read model stores nothing a client sends. It needs two things the docs don't show: a node that verifies a credential stored on another Switchboard, and a `connect.renown.switchboardUrl` set per user at runtime (Connect "fetches the copy once at boot"). Both are Q32, which gates nothing in v1.

### First run

Sign-in needs a network connection once. On a first run with no connection, Connect shows "Sign-in needs a connection once" with Retry, and nothing else is available.

1. The desktop app starts its stack ([15](15-deployment-and-operations.md#desktop-bootstrap)). Connect shows the first-run page with two choices: **This device only** and **Connect to a home Switchboard**, which has an empty URL field. Until M8 the page offers only **This device only**.
2. The user picks one and signs in with Renown.
3. On a desktop, Connect claims the install for the signed-in address: it calls `POST /api/issueyard/bootstrap/claim` on the local Switchboard, and the desktop bootstrap makes that address the local Switchboard's admin ([15](15-deployment-and-operations.md#start-order), Q33). One install belongs to one account.
4. **This device only.** Connect calls `createAccount` on the local Switchboard. The local Switchboard creates the home drive (`account-<short address>`) and the account document (`INIT_ACCOUNT`, with its own URL as `homeUrl`).
5. **Connect to a home Switchboard.** Connect calls `serverInfo` on the URL and refuses a home whose `minimumClientVersion` is above its own version, and any URL that is neither `https` nor loopback. Connect then calls `account` on the home. If the home has no account for this address, Connect calls `createAccount` on the home. A home with a non-empty `ISSUEYARD_ALLOWED_ACCOUNTS` refuses an address that isn't listed, and Connect shows "This Switchboard doesn't accept new accounts. Ask its operator to add your address."
6. On a desktop with a cloud home, Connect registers the device ([Devices](#devices), steps 1 to 3) and then calls `attachReplica` on the local Switchboard for the home drive and for the drive of every membership in the registry. Connect attaches each drive from the local Switchboard with `addRemoteDrive`.
7. An account with no membership sees onboarding's create-workspace page ([12](12-design-system.md#510-onboarding-and-invite)). Connect calls `createWorkspace` on the home with a name and a slug. The home becomes the workspace's owner, puts the caller in the `owners` roster ([02](02-architecture.md#creating-workspaces-and-projects)) and, because it is also the caller's home, records the membership in the account document itself. A workspace created on another Switchboard, such as a team's owner, is followed by `addMembership` on the home.

Between steps 6 and 7, an account whose document has no `displayName` sees the name step: "What should teammates call you?", one required field that takes a display name ([03](03-domain-model.md#account-issueyardaccount)), prefilled with the Renown username when there is one, and a preview of how teammates will see the name ([12](12-design-system.md#510-onboarding-and-invite)). Continue waits for `setAccountName` on the home and goes on to step 7 or to the last workspace. It also calls `setMemberName` on the owner of every live membership without waiting for the answers, and gives each owner 10 seconds, so an owner that can't be reached doesn't hold the step up. At every start, after the membership sync, Connect reads the name from the home and calls `setMemberName` on the owner of every live membership at the URL the registry has now, with the same 10 seconds and errors ignored. That covers an owner the step didn't reach, every way of joining (an admin adding the address, an invite accepted by an existing member, a workspace created on an owner that isn't the home) and a moved workspace. An owner whose profile already has the name writes nothing. Connect keeps no queue of owners for this. An account created before names existed opens a workspace without passing the first run, so the shell sends it to the name step when the account document it holds has no name, and the step returns to the page the user was on. When the shell sent the user and the home can't be reached, the step's failure page offers **Continue without a name for now** beside Retry. It returns to that page, and the shell doesn't ask again until the next session.

A hosted Connect, opened in a browser, skips the choice in step 1: its home is the Switchboard it was deployed with ([15](15-deployment-and-operations.md#the-hosted-images)), and steps 5 and 7 run against it.

A user who started with **This device only** connects a cloud home later with [Changing home](#changing-home), and takes a workspace along with [Moving a workspace to a cloud home](#moving-a-workspace-to-a-cloud-home).

### Identity in the app

- A user is identified by their lowercase Ethereum address. The address is for identity and support, not a label: the UI shows it only behind **Copy wallet address**, in Settings → Profile under Advanced, and for a member who has no name yet.
- The display name is the one the account chose in onboarding, `displayName` in the account document ([03](03-domain-model.md#account-issueyardaccount)). Each owner copies it into the member's `MemberProfile.displayName`: `createWorkspace` from the creator's account, `acceptInvite` from the name the invitee's Connect passes, and `setMemberName` when the account renames. The Renown profile (`username`, `userImage`) is the fallback for an account or a profile without a name, then the short address (`0x12ab…9f3c`). Wherever a member's name shows, a profile without a name shows its handle, and the short address when the handle is still the address stand-in.
- `useRenownAuth()` provides `address`, `displayName`, `avatarUrl`, `login` and `logout`. The account row in the sidebar footer shows the account's name, else this workspace's profile name, else the Renown name, else the short address. Its menu shows the name and `@handle` in this workspace, then Profile settings, Copy wallet address, Renown profile, Theme and Sign out.
- The workspace document caches each member's display data in `members` so lists render without a Renown lookup.

### Offline and credential expiry

After the first sign-in the desktop works offline, including after a restart with no network: the user edits locally, and the edits sync when the network returns. What works offline in each shape is in [02](02-architecture.md#shapes).

- **The kept credentials.** The local Switchboard reads credentials from its own Renown read model, the project's `renown-read-model` subgraph (`auth.renown.source: "self"`, [15](15-deployment-and-operations.md#desktop-bootstrap)). Its trust policy and its bearer-token check both read through it. For each key, the read model asks Renown first. It keeps a credential Renown returns in `${userData}/.ph/issueyard/kept-credentials.json`, mode `0600`, when the credential isn't revoked, names that app key and that address, and carries a proof that address signed. When Renown answers that the key has no credential, it removes the kept one. When Renown can't be reached, the kept credentials answer.
- **What a member accepts offline.** The local Switchboard accepts a signer offline only with a credential it verified online and kept for the same address and the same app key. A key it never verified online is refused, its token and its operations, even when Renown holds a credential for it. The trust policy checks the proof of a kept credential again on every lookup, so an edited file admits nobody. Connect accepts its own key's edits without a lookup, keeps them across a reload, and sends them to the local Switchboard, which accepts them from the kept credential (Q23, passed).
- **Writes the Switchboard signs.** Connect reads credentials from the same read model: the desktop host points `connect.renown.switchboardUrl` at `/graphql/renown-read-model` on the local Switchboard, which serves that path without a token ([14 §2](14-security.md#2-network-exposure)). Connect's trust policy and its Renown client (the credential check after sign-in and on revalidation, and the profile read) go there, and the read model passes the profile read through to Renown. When the owner approves the host key at first run, the Switchboard keeps that delegation as it keeps any credential it verified, so Connect can verify the bot's key offline even if it never met a write of the bot's online. Offline, an operation the local Switchboard signs as the bot, such as `ASSIGN_NUMBER` on an issue created offline, is applied in Connect while still offline, with no dead letter (Q23). Without the kept source, that lookup failed in Connect and the operation became a dead letter on Connect's inbox that stayed after the network returned.
- **Expiry.** A device that stays offline can't renew its credential. Whether Renown still returns an expired credential is Q37; while Renown answers, its answer decides, and the read model keeps or removes what it returns. Offline, a kept credential past its expiry still verifies the operations its key signed, because the operation check reads no date, which is Q37's main path. The token check drops an expired credential, though, so after the expiry the local Switchboard refuses that key's bearer token and Connect can't sync with it. The desktop's Connect reads through that Switchboard ([02](02-architecture.md#read-path)), so it can't read either: the window shows the login page ([Sign-in](#sign-in)), which offline says that signing in needs a connection, until the user signs in again. The app therefore keeps the rule that was Q37's fallback, for every device: "Sign in again to keep working offline" from 3 days before expiry, and edits blocked after expiry until the user signs in again. The install documentation states the offline limit, which is the credential lifetime measured in Q8. A new sign-in for the same key makes every operation it signed verify again (Q37).

### Local key

There is no local key (P25). Every desktop runs the fleet's enforcement flags from M0 (P33), so it can replicate other Switchboards' drives later without a migration, and those flags accept only writes backed by a Renown credential. A solo user signs in with Renown once. After that the desktop works offline, within the limits above, with its own Switchboard as home and owner until the user connects a cloud home.

### Changing home

The account's home changes when a solo user connects a cloud home, or when an account moves from one hosted Switchboard to another. Changing home moves the account registry and the preferences. It moves no workspace.

1. The user opens Account settings → Devices & home, chooses **Change home** and types the new home's URL. Connect calls `serverInfo` on it and applies the checks of [First run](#first-run), step 5.
2. Connect exports the preferences and the memberships from the account document on the old home. On a desktop it reads the local replica of the home drive, so an unreachable old home doesn't block the change.
3. Connect calls `createAccount` on the **new home** with that export as `import`. The new home checks `ISSUEYARD_ALLOWED_ACCOUNTS`, creates the home drive and, as its bot, creates the account document (`INIT_ACCOUNT`, with its own URL as `homeUrl`) and writes the imported preferences and memberships into it. Devices are not imported; each one registers on the new home in step 6. An account that already exists there is returned unchanged, so a retry is harmless.
4. Connect calls `changeHome` on the **old home** with the new URL. The old home, as its bot, dispatches `SET_HOME {homeUrl}` on its copy of the account document and from then on answers every account mutation for this address with `NOT_HOME`. Another device that still points at the old home sees the new `homeUrl` in the account document, follows it, and stores the new URL. If the old home is unreachable, this step is skipped and the other devices are pointed at the new home by hand, in the same settings page.
5. Connect calls `myMemberships` on every owner in the imported registry and reconciles the new home's registry with the answers (`addMembership`, `removeMembership` on the new home). Memberships are read from the owners again because the owners are the authority on who is a member.
6. On a desktop, Connect calls `attachReplica` on the local Switchboard for the new home drive and `detachReplica` for the old one. Each of the account's other devices does the same at its next start, and registers itself on the new home (`registerDevice`).

### Devices

Each desktop app's Switchboard is a device of the account. An owner can't read the account document, which only the account's address may read, so each owner keeps its own `devices` table ([03](03-domain-model.md#switchboard-private-tables)). The account document on the home is the list the user sees, and each owner's table is what that owner enforces.

Registering a device:

1. At the first sign-in on a desktop, the user delegates the local Switchboard's `did:key` through Renown from the first-run page: the Switchboard runs the console session `ph login` runs for the CLI's key, and the user approves it ([15](15-deployment-and-operations.md#desktop-bootstrap), step 8; Q26).
2. Connect calls `registerDevice` on the **home** with the device key, a label ("Alice's laptop") and the client version. The home dispatches `REGISTER_DEVICE` on the account document as its bot.
3. Connect calls `registerDevice` with the same input on **every owner** in the registry. Each owner checks that the caller is a member of a workspace it owns and writes the device to its `devices` table. It admits the device key only through roster sync (`deviceKeysOf(address)`, [Roles as rosters](#roles-as-rosters)), as the member in its permission tables, because the key's credential names the member's address.
4. When the account gains a membership on an owner it didn't know (an accepted invite, a workspace created elsewhere), Connect calls `registerDevice` on that owner for every device in the account document that isn't revoked.
5. At every start, Connect calls `registerDevice` on each owner for its own device with the current client version. The call is idempotent. It keeps the version that the upgrade gate reads ([15](15-deployment-and-operations.md#upgrades-and-version-skew)) current, and it repairs an owner that was unreachable in step 3. Once a day the home also records `TOUCH_DEVICE`.

For the workspaces it replicates, a device's Switchboard never signs operations itself: Connect signs them as the user, and the replica only forwards them. For the workspaces it owns (solo shape) it is the bot like any owner, and its key is delegated to the user's own address.

Signing out a device (a lost laptop, for example):

1. The user opens Account settings → Devices & home on any signed-in Connect and chooses **Sign out device**.
2. Connect calls `revokeDevice` on the **home**, which dispatches `REVOKE_DEVICE`.
3. Connect calls `revokeDevice` on **every owner** in the registry. Each owner marks the device revoked in its `devices` table, removes the key from its permission tables and calls `invalidateCredential(address, chainId, deviceKey)`.
4. An owner that was unreachable gets the same call from the next Connect of the account that starts: every start replays `revokeDevice` on each owner for each revoked device in the account document. The call is idempotent.
5. The owner refuses the revoked key on its sync path at once: the key joins the refused set of `agent-revocation.js`, and the owner answers its bearer token with 401 on the next request (Q36 passed, 20 ms in the spike). `invalidateCredential` alone doesn't refuse it while Renown still holds the delegation, so the refused set is the mechanism. The dialog needs no interval text. A device whose key was refused doesn't resume by itself when the key leaves the set; revocation is final.

Whether Renown can delegate a Switchboard's key from Connect, and whether owners admit it as the member, is Q26. If either fails there is no device list ([13](13-open-questions.md#spike-outcomes-and-what-ships)).

### Another device

A phone or another computer joins with an address, and a QR code carries it so nobody types it. **Settings → Workspace → General → Sync on another device** shows the code and the address of the workspace.

- **The code** holds `issueyard://connect?url=<origin>/d/<driveId>&key=<appKey>`: the workspace's address, and the server's app key. It holds no credential. Whoever scans it still signs in with Renown, and the server still answers members only.
- **Scanning.** A device with a touch screen and a camera offers **Scan QR code** wherever the app asks for an address: the first run, the login page's **Use another account**, and a drive's connection form. The scanner also reads a plain `https` address of a workspace or a Switchboard. It refuses `http`, a loopback address and any other text.
- **First run.** A scan fills the home in and goes on to sign-in. When the code names an app key, Connect compares it with the one the server publishes before it signs in, and stops on a difference. After the sign-in it opens the scanned workspace.
- **A workspace a desktop owns** has a loopback address, which no other device can call. The settings page offers **Share through Tailscale** instead: the desktop adds its paths to Tailscale Serve ([14](14-security.md#2-network-exposure)) and shows the code of its `https://<machine>.<tailnet>.ts.net` address. The two devices sync only while the desktop is on. A drive app has no server of its own, so it shows the code of the Switchboard it syncs with.
- **Addresses seen from elsewhere.** The desktop stores itself as `http://127.0.0.1:<port>` in the workspace, the membership and the account. A device that reached it by another address reads a stored loopback address as the address it used. It never writes that address back, so the documents keep naming the desktop.

A phone has no Switchboard, so it isn't in the device list above. Its reactor syncs as the signed-in user ([15](15-deployment-and-operations.md#the-phone-app)).

## Who did what

Every Powerhouse operation stores its signer: `{ user: { address, chainId }, app: { name, key } }` plus signatures. Issueyard derives all attribution from it (whether reducers, processors and the history each see a verified signer is Q18):

| Signer | Shown as |
|---|---|
| A member's address with the Connect app key | The member |
| A member's address with a registered agent key (`workspace.agents[].appKey`) | "Agent label (for Member)", for example "Claude Code (for Alice)" |
| The owning Switchboard's app key (`workspace.switchboard.appKey`), whatever the address | "Issueyard" (system), or "GitHub" when the operation came from sync |

The bot is recognized by its app key only. In the solo shape the desktop Switchboard's key is delegated to the user's own address, so the address can't tell the bot from the user. A hosted bot signs in with an address of its own ([15](15-deployment-and-operations.md#bot-identity)).

`app.name` is not covered by the signature, so agent identity is matched on `app.key`, never on the name. Operations from an unknown agent key show the human address with "via unknown app".

## Roles

Roles are per workspace:

| Role | Can |
|---|---|
| Owner | Everything, including deleting the workspace, moving it to a cloud home and changing owners. At least one owner always exists. |
| Admin | Manage members, roles below owner, projects, statuses, labels, GitHub connections and repositories. Edit all issues. |
| Member | Create and edit issues, plans, comments, cycles, initiatives, views and dashboards. Create private views. |
| Guest | Read everything they can see and add comments and reactions. Cannot change issue fields. Not offered in trusted-team mode. |

The creator of a workspace is its first owner, from M1. Agents act for a human and get that human's role. An agent key can be revoked by its human or by an admin (`revokeAgent`). The full rules are in the [role matrix](#role-rules).

### Project restriction

A project can be restricted to a subset of members. Restricted projects live in their own drive ([architecture](02-architecture.md#drives)), because anyone who can read a drive receives all its documents during sync. The choice is made when the project is created and can't change in v1. Owners and admins are always in every project roster. Members outside a project's roster:

- don't see the project, its issues or its plans anywhere, including search, views, dashboards and the inbox;
- can't reference its issues except by key, which resolves to "Not found".

Restricted projects arrive in M8 and don't exist in trusted-team mode. A restricted document is born with the workspace-roster policy template, and its project drive, its roster and its table rows restrict it, which differs from the Q38 recipe in [02](02-architecture.md) and [14](14-security.md) that put the restriction on the drive alone. Making an existing project restricted, or lifting a restriction, would copy every document to another drive with new ids and lose their operation history. That is a backlog item.

## Enforcement

Powerhouse offers two authorization layers, and neither has roles. Issueyard builds roles on top of them. Every layer is on from M0 on every desktop (P33). The settings that turn them on are in [14 §3](14-security.md#3-settings-per-shape), which is the one normative settings table.

| Layer | What we use it for |
|---|---|
| **Switchboard permission tables** (`AUTH_ENABLED`, `DOCUMENT_PERMISSIONS_ENABLED`, `REQUIRE_AUTHENTICATED_CALLER`; `DEFAULT_PROTECTION` off, with every drive protected explicitly) | The drive gate. Only members can sync a workspace drive or a restricted project drive. `createWorkspace` and `createProject` protect each drive's id with `setDocumentProtection` before the drive exists, and admit each roster address with WRITE on the drive through `documentPermissionService.grantPermission` (Q3); documents inherit the drive's protection once linked. Every roster gets WRITE, guests included, because guests push comment and reaction operations; what each role may do is decided by the in-document grants below. A member's registered device keys are admitted as the member and removed when the device is signed out ([Devices](#devices)). `DEFAULT_PROTECTION` stays off because with it on the owner refuses every document a member's Connect creates, and one refused create stalls that member's later edits without telling her (Q38). |
| **In-document grants** (`auth` scope with `reactor-group` roster principals; flags `documentDecisions` → `authEnforcement` → `authGroups`) | Role rules inside a drive: guests may only run comment and reaction operations; only admins may run project configuration operations; only the bot may run system operations (`ASSIGN_NUMBER`, `APPLY_REMOTE`, …). |
| **Index subgraph** (`indexAccess` and `applyReadableFilter` on the processor tables, `assertCan*` and role checks in mutations) | Every list, search, dashboard and inbox query is filtered to documents the caller can read. Every administrative mutation checks the caller's role before it writes. Its `deleteWorkspaceDocument` mutation is the only way to delete an issue, plan, initiative, dashboard or view; it checks the role rule for each kind before deleting (P18). |
| **Reactor subgraph write mutations** (`execute`, `executeAsync`, `executeBatch`, `createDocument`, `createEmptyDocument`, `deleteDocument` and the relationship mutations at `/graphql/r`) | Refused to every caller outside `ADMINS`. They check only the permission tables and sign an unsigned action as the Switchboard, so the document's policy then evaluates the bot: Q38 had a guest redact a comment, run a bot-only operation, delete a document and add an outsider to the owners roster this way. Connect needs only the sync mutations of that subgraph (`touchChannel`, `pushSyncEnvelopes` and the poll). No setting closes them on `6.3.0-dev.20`; our `reactor-writes` Switchboard plugin does, on every host from M0 ([14 §3](14-security.md#3-settings-per-shape)). |
| **MCP routes** | The caller's bearer token resolves to a member or agent; the same checks apply before submitting. An agent's rights are its access level (`READ_ONLY` or `ISSUES`) and its GitHub switch, capped by its human's role. |
| **Agent key check** (Switchboard) | On revocation the Switchboard calls `subgraph.credentials.invalidateCredential(address, chainId, appDid)`. Other replicas keep their cache until it expires, so the Switchboard also refuses operations signed by a revoked or expired `workspace.agents` key itself on the MCP, GraphQL and sync routes. |
| **UI** | The UI reads the caller's role from the rosters and hides or disables controls. `useCanExecute` refines the answer per operation when grants are enforced. A `denied` error shows a toast explaining the role required. |
| **Consumer-side checks** ([14 §4](14-security.md#4-authorization-invariants)) | Processors, the index and the UI treat bot-only operations not signed by the bot's app key as forged, derive attribution from the signer only, and never trust `actorLabel`, `createdBy` or `agentId` from a non-bot signer. |

### Roles as rosters

Each workspace has five `powerhouse/reactor-group` rosters (owners, admins, members, guests and bots), created with the workspace in M1 with the creator in `owners` and the owning Switchboard's address in `bots`. Each restricted project has a roster of its own. Changing a role is one roster operation, dispatched by the bot from the `setRole` mutation ([Role rules](#role-rules)).

A drive's policy does not reach the documents created in it (Q2), so every document is born with its policy: the client that creates it, Connect or the bot, writes the template into the document's initial state, and the creating `UPGRADE_DOCUMENT` carries it to every peer. Members need no `auth` grant to create issues, plans and views, offline included. The template carries no `creator`, so the creating member's key gets no right over the policy. When the owner's bot first sees a document, it **adopts** it: it sends every grant that names a roster again, unchanged, with `SET_GRANT`. Until a roster is named by an operation in the `auth` scope, the reactor resolves it only while that scope has no operation, so without adoption the first later change to the policy drops every roster grant, at a different moment on each peer (Q38). The template grants:

| Principal | Grant |
|---|---|
| Owners, admins, members, guests and bots rosters | `read` on all scopes |
| Guests roster | `execute` limited to `ADD_COMMENT`, `EDIT_COMMENT`, `DELETE_COMMENT`, `ADD_REACTION`, `REMOVE_REACTION`, `WATCH`, `UNWATCH`, `ADD_PLAN_COMMENT`, `DELETE_PLAN_COMMENT` |
| Members roster (or the project roster for a restricted project) | `execute` on the `global` operations a member may run, listed by name, so system and configuration operations are left out |
| Admins roster | The members' operations plus the configuration operations |
| Owners roster | The admins' operations plus `SET_SWITCHBOARD` |
| Bots roster | `execute` on all scopes, because GitHub sync and automation create issues, move statuses and write comments. System operations (`ASSIGN_NUMBER`, `REGISTER_PLAN`, `UNREGISTER_PLAN`, `ASSIGN_PLAN_NUMBER`, `RENUMBER`, `RAISE_NUMBER_FLOOR`, `SET_SYNC_STATUS`, `APPLY_REMOTE`, `MARK_PUSHED`, `SET_CONFLICT`, `REPOINT_GITHUB_ISSUE`) are granted to it alone. |
| The founding bot's address | `execute` on `auth`. A policy with no `creator` must keep an address that may administer it; a roster grant doesn't count. |

Grants are evaluated in order and the last applicable one wins, so the list runs from guests to bots. Only the bot writes policies; owners and admins hold no `execute` on `auth`, so adoption always comes before any other change. A drive's own policy follows the same shape: the role rosters read it; members, admins and owners may run `ADD_FILE` and `ADD_FOLDER` on it and `ADD_RELATIONSHIP` on its `document` scope; the bots roster and the founding bot's address may do everything, because the bot adds the rosters to the drive before the bots roster exists. A guest's Connect therefore can't add a document to the drive.

A roster's policy can't name a roster, so the roster documents grant `read` to `anyone`, which the drive gate bounds to the workspace's members, and `execute` to the bot's address only. A role never changes outside `setRole`.

The bot is recognized by its app key ([Who did what](#who-did-what)), and named in policies through the bots roster, never by address. Changing the bot is therefore one `SET_SWITCHBOARD` operation, one `ADD_MEMBER` on the bots roster and one `SET_GRANT` on each roster's own policy, which the owner's Connect and the old bot dispatch in the same step; no other document changes ([Moving a workspace to a cloud home](#moving-a-workspace-to-a-cloud-home)). A workspace born on a solo desktop carries the bots roster from its first day for this reason (Q38).

The bot's own writes pass because each policy grants the bots roster: a processor's `module.dispatch` and a mutation's `request.clients.write` sign as the Switchboard and are decided by the document's policy, never by the permission tables (Q20).

**Configuration operations** are admin-only: on the project, `SET_PROJECT_DETAILS`, `SET_FEATURES`, `ARCHIVE_PROJECT`, `RESTORE_PROJECT`, `SET_AUTOMATION`, and all status, label and repository operations; on the workspace, `SET_WORKSPACE_NAME`, `SET_WORKSPACE_APPEARANCE`, `SET_WORKSPACE_SETTINGS` and `REMOVE_MEMBER_PROFILE`; on issues, `REDACT_COMMENT` ([05](05-issues.md#comments), P27). Cycle operations are member-level. `SET_SWITCHBOARD` is owner-only.

The bot-only list also includes `INIT_WORKSPACE`, `INIT_PROJECT`, `REGISTER_PROJECT`, `UPDATE_PROJECT_ENTRY`, `SET_PROJECT_KEY`, `SET_WORKSPACE_SLUG`, `UPSERT_MEMBER_PROFILE`, `SET_MEMBER_GITHUB`, `ADD_GITHUB_CONNECTION`, `REMOVE_GITHUB_CONNECTION`, `REGISTER_AGENT`, `UPDATE_AGENT`, `REVOKE_AGENT`, `IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT`, `APPLY_REMOTE_COMMENT_DELETE`, every roster operation, and the account document's operations other than `SET_PREFERENCE`. Rules that depend on the caller rather than the operation ("your own profile", "your own agent", "your own connection", "your own comment", "your private view") can't be expressed as grants. They are checked by the mutation that dispatches the bot operation ([03](03-domain-model.md#workspace-issueyardworkspace)), or by the reducer comparing the signer with state (comment `author.address`, view `ownerAddress`).

A **roster sync** job on the owner mirrors roster membership into the Switchboard permission tables, so the drive gate follows the same roles, and keeps owners and admins in every restricted project's roster when roles change. It runs after every roster operation the bot signed and once a minute. It applies only roster operations signed by the bot; a roster operation from any other signer is forged ([14 §4](14-security.md#4-authorization-invariants)) and admits nobody. The index subgraph runs the job from M1 in every shape; the automation processor tells it when a roster operation arrives. Before invitations (M8), the members it admits are the ones the seed generator and the harnesses write into the rosters as the bot ([16](16-testing-and-verification.md#shared-harnesses)).

#### Building and adopting a policy

What M1 implements, as Q38 ran it ([`spikes/q38/lib.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q38/lib.ts)), so no spike runs again:

1. **One template per document type**, built from the workspace's roster ids and the founding bot's address. Each model exports its own from `document-models/<model>/policy.ts`, so Connect, `createWorkspace`, `createProject` and the bot build the same grants. Grant ids are fixed strings that start with the template version (`iy1-guests-read`, `iy1-members-edit`, …). Execute grants list operations by name, as the table above does.
2. **Born with it.** The creating client drafts the document, puts the template in its initial state (`state.auth`) and stores it; the creating `UPGRADE_DOCUMENT` carries it. The drive model drops `initialState.auth`, so for a drive the policy goes on the drafted document's state instead ([02](02-architecture.md#creating-workspaces-and-projects)). Rosters are born with the roster policy, which names addresses only, and are never adopted.
3. **Adoption** is one job of the bot, in the bot's own `execute`: a `SET_GRANT` for every grant of the policy that names a roster, unchanged and in the policy's order. It always comes before any other operation in the document's `auth` scope. `createWorkspace` and `createProject` adopt what they create. On the owner, an adoption job ([02](02-architecture.md#side-effects)) adopts every document in a workspace drive that still carries a template's unadopted grants or the grants of an earlier template version; the job is keyed by document id and template version, so a document is adopted once per version. A document on an earlier version gets the current grants first and loses the old ones after, so it never lacks an `auth` administrator.
4. **The check before adoption.** The job compares the document's policy with the template of its type: the same grants, in the same order, with the same ids, principals and capabilities, and no `creator`. A template of an earlier version that this release still knows counts as equal; after adoption the bot brings it to the current version with further `SET_GRANT`s. Anything else is **off-template**.

A member's client chooses the initial state of a document it creates, so it can write another policy, or name its own key as `creator`, which may always rewrite that policy. The platform stores such a document everywhere and reports nothing (Q38). No setting or plugin can refuse it on push without refusing the rest of that push (Q27), so it is detected and quarantined, never prevented. An off-template document:

- is not adopted, and the bot writes nothing else to it;
- is kept out of `issue-index`: it appears in no list, search, view, dashboard, inbox or MCP answer, and the index records it as quarantined with its creator's address and app key;
- produces a `forged_operation` notification to owners and admins from M6 ([11](11-notifications-and-dashboards.md#event-types));
- can be deleted by an owner or admin through `deleteWorkspaceDocument`.

Its creator's own device still holds it, as it holds anything it syncs. The harm is bounded to that one document: the creator's key gets no grant on any other document, roster or drive, because only the bot holds `execute` on `auth` in a template, and a member's `SET_GRANT` on someone else's document is refused at dispatch (Q38).

#### The account document

The account document lives in the account's home drive, which belongs to no workspace ([02](02-architecture.md#the-account-registry)), so no roster can name who writes it. Its template, `accountPolicy(accountAddress, homeBotAddress)` in `document-models/account/policy.ts`, names two addresses instead:

| Principal | Grant |
|---|---|
| The account's address | `read` on all scopes, and `execute` limited to `SET_PREFERENCE`, which the account's own Connect dispatches |
| The home's bot: the address the home Switchboard signs with | `read` and `execute` on all scopes, and `execute` on `auth`. It runs `INIT_ACCOUNT`, `SET_HOME`, the membership operations, from M8 the device operations, and from Account v3 `SET_DISPLAY_NAME`, through the home's mutations |

- `createAccount` writes the template into the document's initial state, as for every other document ([Building and adopting a policy](#building-and-adopting-a-policy)). No grant names a roster, so there is nothing to adopt, and the adoption job, which looks only at workspace drives, never touches it.
- The bot is named by address here, not through a bots roster. An account document never changes home: changing home creates a new account document on the new home, born with that home's bot address, and the old home only runs `SET_HOME` on its own copy ([Changing home](#changing-home)).
- In the solo shape the home Switchboard's key is delegated to the user's own address ([Devices](#devices)), so both principals are one address and the account's own Connect may run every account operation. That is no wider than the home drive gate, which admits only that address anyway. On a hosted home the bot has an address of its own, and the account runs only `SET_PREFERENCE`.

### Role rules

One row per action. "Own" means the caller's own profile, agent, connection, comment or private view. An agent is also capped by its human's role, so a guest's agent can do no more than a guest. A replica Switchboard has no role: it forwards what Connect signed and never writes to a drive it doesn't own.

| Action | Owner | Admin | Member | Guest | Agent `READ_ONLY` | Agent `ISSUES` | Bot | Replica | Enforced by |
|---|---|---|---|---|---|---|---|---|---|
| Read the workspace drive | yes | yes | yes | yes | yes | yes | yes | syncs as the member's device | Drive gate; index subgraph filter; MCP route |
| Read a restricted project | yes | yes | roster only | roster only | as its human | as its human | yes | as the member | Drive gate of the project drive; index subgraph filter |
| Create and edit issues, plans, cycles, initiatives, shared views and dashboards | yes | yes | yes | no | no | yes, within the tools of [10](10-agent-api.md#tools) | yes | no | Grant (members roster); MCP route (access level) |
| Comment and react (`ADD_COMMENT`, `ADD_REACTION`, `REMOVE_REACTION`, `ADD_PLAN_COMMENT`) | yes | yes | yes | yes | no | yes | yes | no | Grant; MCP route |
| Edit or delete a comment (`EDIT_COMMENT`, `DELETE_COMMENT`, `DELETE_PLAN_COMMENT`) | own | own | own | own | no | edit own, never delete | no | no | Reducer (signer against `author.address`); the Q18 fallback moves it to mutations. MCP route for the agent rule ([10](10-agent-api.md#limits-on-agents)). |
| Redact a comment (`REDACT_COMMENT`) | yes | yes | no | no | no | no | no | no | Grant (admins roster) |
| `WATCH` or `UNWATCH` themselves | yes | yes | yes | yes | no | for its human | yes (auto-watch) | no | Grant |
| `WATCH` or `UNWATCH` another address | yes | yes | no | no | no | no | yes | no | The UI (the `watchAction` helper). A grant can't compare the input with the signer, so a raw client can still write it; a condition on the input is checked with Q2 (`authConditions`). The change always shows in the activity ([14 §4](14-security.md#4-authorization-invariants)). |
| Project configuration (details, features, statuses, labels, repositories, automation, archive) | yes | yes | no | no | no | no | status and sync fields only | no | Grant (admins roster) |
| `createProject`, `setProjectKey` | yes | yes | no | no | no | no | dispatches | no | Mutation (role check), then bot operations |
| Workspace name, appearance, settings | yes | yes | no | no | no | no | no | no | Grant (admins roster) |
| `setWorkspaceSlug` | yes | yes | no | no | no | no | dispatches `SET_WORKSPACE_SLUG` | no | Mutation (role check, slug reservation) |
| `createInvite`, `revokeInvite`, `removeMember`, `setRole` for admins, members and guests | yes | yes | no | no | no | no | dispatches | no | Mutation |
| `setRole` to or from owner, `removeMember` of an owner | yes | no | no | no | no | no | dispatches | no | Mutation. `setRole` and `removeMember` refuse a change that would leave no owner. |
| `deleteWorkspace`, `moveWorkspace`, `SET_SWITCHBOARD` | yes | no | no | no | no | no | no | no | Mutation (role check); grant (owners roster) for `SET_SWITCHBOARD` |
| Own profile and membership (`setHandle`, `setAutoWatch`, `setMemberGitHub`, `leaveWorkspace`) | own | own | own | own | no | no | dispatches | no | Mutation (caller is the profile's address). The last owner can't leave. |
| `addGitHubConnection` | own | own | own | no | no | no | dispatches | no | Mutation |
| `removeGitHubConnection` | yes | yes | own | no | no | no | dispatches | no | Mutation (own connection, or admin) |
| `approveAgent` | own | own | own | own | no | no | dispatches `REGISTER_AGENT` | no | Mutation (the caller is the agent's human) |
| `revokeAgent` | yes | yes | own | own | no | no | dispatches `REVOKE_AGENT` | no | Mutation (the agent's human, or admin) |
| Delete an issue (`deleteWorkspaceDocument`) | yes | yes | creator | no | no | no | deletes | no | Mutation (P18); no MCP tool deletes |
| Delete a plan, initiative, dashboard or shared view | yes | yes | yes | no | no | no | deletes | no | Mutation (P18) |
| Delete a private view | its owner | its owner | its owner | no | no | no | deletes | no | Mutation (P18) |
| Post to GitHub: non-internal comments, publishing, and edits to synced fields of a tracked `TWO_WAY` issue | yes | yes | yes | comments only | no | only with `mayPostToGitHub` (P26, P38) | yes | no | MCP route (`denied: github_posting`); github-sync checks the switch again before it pushes an agent-signed operation |
| Bot-only operations | no | no | no | no | no | no | yes | no | Grant (bots roster); consumer-side check on the app key |

Two kinds of action don't depend on a workspace role:

- `createAccount`, `changeHome` and `createWorkspace` are open to the signed-in account on a desktop, and on a hosted Switchboard to the accounts that `ISSUEYARD_ALLOWED_ACCOUNTS` allows (every authenticated account when it is empty). The mutation checks it. No agent calls them.
- `clearDeadLetter`, the retry of a processor and the index rebuild are open to callers in `ADMINS`: the local user on a desktop and the operators on a hosted Switchboard ([14 §10](14-security.md#10-sync-safety)).

github-sync also refuses to push anything an agent with `READ_ONLY` access signed, so an agent that bypasses the MCP route with its delegated key still can't reach GitHub ([14 §5](14-security.md#5-identity-agents-and-devices)).

### Enforcement per shape

| Shape | From | Enforcement |
|---|---|---|
| Solo, one device | M0 | The final flags and settings of [14 §3](14-security.md#3-settings-per-shape), on. The user's address holds every grant and is the local Switchboard's admin, so everything is allowed to them. The Switchboard binds `127.0.0.1` and still requires the account's token ([14 §2](14-security.md#2-network-exposure)). There is no flags-off mode (P25), and no flag is ever turned on over existing data (P33). |
| Several devices, or a team (the owner is a hosted Switchboard) | M8 | The same flags on every node that syncs the workspace, replicas included, set once in `connect.reactor.featureFlags`, which both hosts read as `protocol`. The flags are part of the deployment contract; a node with different flags diverges permanently. The owner's permission tables are the drive gate, and the owner enforces every operation that syncs up from a replica. |

When grants are enforced, an offline change by someone whose access was revoked turns into a denied operation once the revocation arrives, if the owner's table still admits them; once their table row is gone, the owner refuses the push and it waits in their dead letter. The issue shows "This change was reverted because your access changed".

`DEFAULT_PROTECTION` may differ between nodes of one fleet: it changes only what a Switchboard serves of a document with no policy and what its tables admit, and no document here lacks a policy (Q38). The desktop runs it off like the hosted shape, so one rule set covers both.

### Trusted-team mode

If Q2, Q3 or Q20 fails on `6.3.0-dev.17`, v1 ships in trusted-team mode (P36). The product owner takes the decision once, at M0 exit ([13](13-open-questions.md#spike-outcomes-and-what-ships)). It is a property of the release, not a setting: the four enforcement flags are then `false` in every build ([14 §3](14-security.md#3-settings-per-shape)), and no document carries a policy. With the flags off a reactor still checks a policy a document carries, without its roster grants, so a member's Connect would refuse its own writes and hide the documents from her (Q38). The drive gate, `DEFAULT_PROTECTION` off with explicit protection per drive, and the closed reactor subgraph write mutations are the same as with enforced roles.

What is lost:

- **Roles are advisory.** Every member can write everything in the drive. The UI, the mutations and the MCP routes still apply the owner, admin and author rules of the [role matrix](#role-rules), but a member with a raw client can dispatch any operation that isn't bot-only, `ADD_STATUS` and `SET_SWITCHBOARD` included, and nothing rejects it. Settings → Members says so in a banner ([12](12-design-system.md#59-settings)).
- **No guests.** A guest could write everything, so the role isn't offered. Invites offer member and admin, and the guests roster stays empty.
- **No restricted projects.** `createProject` refuses `restricted: true`.
- **No "reverted because your access changed".** Nothing is denied after sync.

What still holds:

- **The drive gate decides who is in.** The owner's permission tables admit only the addresses in the workspace's rosters and their device keys. Roster sync applies only the roster operations the bot signed, so a member can't admit someone by editing a roster with a raw client.
- **Bot-only operations.** Consumers ignore a bot-only operation that isn't signed by the bot's app key and notify admins ([14 §4](14-security.md#4-authorization-invariants)). The reducers refuse it too when Q18 passes. This holds only while the reactor subgraph's write mutations are closed: through them a member's operation is signed by the bot's key, and roster sync, the `deleteWorkspaceDocument` rule and this check all accept it.
- **Deletes** go through the `deleteWorkspaceDocument` mutation and its role rule (P18).
- **Agent limits** are checked by the MCP route and again by github-sync.
- **The bot is not an admin.** On a hosted Switchboard it writes with a dedicated signer that the owner grants per drive ([14 §4](14-security.md#4-authorization-invariants)). Neither the bot nor any member is ever put into `ADMINS`; on a desktop the one admin is the install's user, whose address the local bot's key is delegated to.

With `authEnforcement` off, `useCanExecute` returns `"unsupported"`, which is not a denial. The UI therefore derives every control's state from the caller's role in the roster documents, in both modes, and uses `useCanExecute` only as a refinement when its status is `"ready"`. The docs tie the check that a credential binds a key to its address to `authEnforcement`, so whether a signer's address is verified in this mode is part of Q18. Until it is measured, an address in the activity is a claim made by someone the drive gate admitted.

## Invitations

Inviting needs an owner that other people can reach, so it needs a hosted owner and arrives in M8. On a workspace that a desktop owns, Settings → Members says "Move this workspace to a cloud home to invite people".

1. An admin opens Settings → Invites & roles and creates an invite with a role and an optional list of restricted projects. Connect calls `createInvite` on the **owner**. The owner stores the invite (the token's hash, role, projects, expiry, maximum uses, created by) in its `invites` table and returns `https://<the owner's Connect>/invite/<token>`. The token is 128 bits of randomness ([14 §6](14-security.md#6-secrets)).
2. The invitee opens the link. In a browser it opens the invite page of the owner's Connect. That page also offers **Open in the desktop app**, which opens the deep link `issueyard://invite/<token>?owner=<owner URL>`. The desktop app shows the owner URL and asks before it contacts it. Either way the page shows the workspace name, the role and whether the link is still valid, from the `invite` query on the owner, and asks the invitee to sign in with Renown.
3. The invitee's Connect records the owner URL as pending on the device, then calls `acceptInvite(token)` on the **owner**. The caller is the invitee's address, taken from their token. The owner checks the token's hash, expiry, uses and revocation. As the bot it adds the address to the role's roster and to the listed project rosters, and writes the `MemberProfile` (`UPSERT_MEMBER_PROFILE`). The invitee's Connect passes the account's name as `acceptInvite(token, displayName)`, because the owner can't read the account document; an account without a name gives one on the invite page before it joins. Connect leaves the argument out when the account has no name. An owner from before M9 refuses the argument as unknown, and Connect then asks it once more without the name, which `setMemberName` brings at the next start. The profile's `displayName` is that name, else the Renown username, and its `handle` is derived from that name, else from the Renown username, else the short address, suffixed `-2`, `-3`, … when taken ([03](03-domain-model.md#workspace-issueyardworkspace)). Roster sync admits the address. The owner returns the membership: workspace id, drive id, slug, name, role and the drives of the restricted projects the invitee may read. A second `acceptInvite` with the same token by the same address returns the same answer and counts no use.
4. The invitee's Connect calls `addMembership` on **its own home** with that answer and the owner URL it called. The caller is the account itself, authenticated by its own token; the owner never writes to another account's home. An invitee with no home yet goes through [First run](#first-run) first: a desktop can always be its own home, and a browser-only invitee needs an account on a hosted home that admits them.
5. The invitee's Connect calls `registerDevice` on the owner for each of the account's devices ([Devices](#devices), step 4). On a desktop it calls `attachReplica` on the local Switchboard and attaches the drive.
6. If step 4 or 5 fails, nothing is lost. At every start, Connect calls `myMemberships` on each known owner (the owners in the registry plus the pending ones on the device) and calls `addMembership` on the home for every workspace the home doesn't list. Both calls are idempotent.

Invites expire after 7 days, admit one acceptance unless the admin set more, and can be revoked (`revokeInvite` on the owner); a spent link says so.

An admin can also add a member directly by address or ENS name. An ENS name is resolved once, and the address is what the admin confirms and the roster records. Connect calls `setRole` on the owner for an address that isn't a member yet, which adds the roster entry and the profile as in step 3. The new member's Connect finds the workspace through `myMemberships` at its next start if it already knows that owner. Otherwise the admin sends the workspace's URL, and opening it runs the same reconciliation.

### Leaving a workspace

1. The member opens Settings → Workspace and chooses **Leave workspace**. Connect calls `leaveWorkspace` on the **owner**. The owner does what [Removing a member](#removing-a-member) does, for the caller. It refuses the last owner with "Make someone else an owner first".
2. Connect calls `removeMembership` on its **home**, which dispatches `REMOVE_MEMBERSHIP` and sets `leftAt`.
3. Each of the account's devices sees the membership as left at its next start, and calls `detachReplica` on its local Switchboard, which removes the remote and deletes its copy of the drive.

### Removing a member

Removing a member, a member leaving and an admin demoted below the invite right all revoke the invites that the address created. Membership changes are serialized per workspace. Roles are read only from roster operations that the bot signed. Removal also deletes the member's notifications.

An admin removes a member from Settings → Members (P23). Only an owner removes an owner, and the last owner can't be removed.

1. Connect calls `removeMember` on the **owner**. The owner takes the address out of every roster, including restricted project rosters, dispatches `REMOVE_MEMBER_PROFILE`, revokes their agents (`REVOKE_AGENT`), drops their rows and their device keys from the permission tables, and removes their GitHub connections from this workspace. Repositories bound through one of those connections pause with "Needs a connection" until an admin picks one ([08](08-github-sync.md#authentication)). Their issues, comments, plans and shared views stay and show "Former member" where their name was. Their private views and their notifications are deleted.
2. The owner can't write to the removed account's home. The removed member's Connect loses sync for the drives. Their device keeps what it held: if the roster change reached it before the table row went, its own reactor stops showing the workspace's documents to them; if not, they keep reading their copy until step 3 deletes it (Q38). At its next start it calls `myMemberships` on that owner, which no longer lists the workspace, and then `membershipStatus`, which tells a non-member that they were removed.
3. That Connect calls `removeMembership` on its home and shows "You no longer have access to Acme". Each of the account's devices calls `detachReplica` on its local Switchboard at its next start.

### Deleting a workspace

Only an owner can delete a workspace, from Settings → General, after typing its slug (P22).

1. Connect calls `deleteWorkspace` on the **owner**. The owner revokes every agent and invite, deletes the GitHub connections (and their tokens when no other workspace uses them), removes the workspace drive and every restricted project drive, and deletes its tables of the workspace (index rows, notifications, allocator and sync state). Attachment bytes referenced only by the deleted documents are purged. The slug stays reserved for 30 days, and the owner keeps the workspace id with the reservation. There is no undo.
2. Each member's Connect loses sync. At its next start `myMemberships` no longer lists the workspace, and `membershipStatus` answers that the workspace was deleted, which is how the UI tells "deleted" from "removed".
3. That Connect calls `removeMembership` on its home and shows "Acme was deleted". Each device calls `detachReplica` on its local Switchboard.

### Moving a workspace to a cloud home

A workspace that a desktop owns can move to the account's cloud home, one way (P35). It is how a solo user starts to share a workspace or to use it from a second device. Moving back to a desktop, or between two hosted Switchboards, is a backlog item.

Only an owner of the workspace can move it, from Settings → Workspace → **Move workspace to a cloud home**, on the desktop that owns it. The action is available when the account's home is a hosted Switchboard ([Changing home](#changing-home)), the desktop is online and nothing waits to sync.

1. The dialog names the cloud home and lists what the move does not carry: GitHub connections must be connected again, and agents must be paired again, because tokens and agent delegations never leave the Switchboard they were given to.
2. The owner confirms, and the steps of [02](02-architecture.md#moving-a-workspace-to-a-cloud-home) run. Connect calls `moveWorkspace` with phase `PREPARE` on the **cloud home**, which reserves the slug and returns its identity, and with phase `FREEZE` on the **desktop**, whose bot stops its jobs for the workspace and whose Switchboard starts sending the drives to the cloud. The drives, the attachment bytes and the tables that can't be rebuilt are copied to the cloud, and the dialog shows the progress.
3. The dialog asks the owner once more, because the next step can't be undone. The owner's Connect signs `SET_SWITCHBOARD` on the workspace document, naming the cloud Switchboard, and the desktop's bot adds the cloud Switchboard's address to the bots roster and to each roster's own policy. No other document changes. Connect then calls `moveWorkspace` with phase `FINALIZE` on the **cloud home**, which rebuilds its private tables from the documents, takes ownership and records the new owner URL on the membership in the account document (`UPDATE_MEMBERSHIP`). The desktop keeps the drive as a replica and registers as a device of the new owner.
4. Settings → GitHub and Settings → Agents show "Reconnect" and "Pair again" for each entry that the move left behind.

Until the owner signs `SET_SWITCHBOARD`, **Cancel** calls `moveWorkspace` with phase `CANCEL` on both Switchboards, the desktop first, and leaves the workspace on the desktop unchanged. After it, the cloud Switchboard owns the workspace, and a failed `FINALIZE` is retried until it succeeds. What the operator of the cloud home does is in [15](15-deployment-and-operations.md#move-a-workspace-to-a-cloud-home). `SET_SWITCHBOARD` is also how an owner replaces a bot key that was lost or changed ([15](15-deployment-and-operations.md#bot-identity)).

## Agent identities

Agents need keys of their own, whatever MCP client they run in, so their changes are attributed and revocable:

1. In Issueyard, a member opens **Settings → Your agents → Pair agent** (an account section), picks the workspaces the agent may work in with what it may do in each, and gets a one-time pairing code.
2. The agent generates a `did:key`. The member approves the delegation in Renown, the same authorization `ph login` asks for when it delegates the CLI's key ([10](10-agent-api.md#pairing)).
3. Issueyard registers the key in `workspace.agents` of each chosen workspace with a label ("Claude Code on alice-laptop"), and that workspace's access level and GitHub switch (`approveAgent` on the owner). The member can later add workspaces, change them or remove the agent from one without pairing again.
4. The agent calls the MCP server with a bearer token minted for that key and pre-signs its operations, so the Switchboard stores them as the agent's, not its own. The full pairing flow, access levels and renewal are in [10](10-agent-api.md).

A guest can't pair an agent, because `approveAgent` needs the member role. A "guest's agent" is therefore a member's agent after the member was demoted to guest.

Agents with their own Ethereum address (their own role, not a human's) are a backlog item: no documented headless sign-in flow exists yet.

## GitHub identity

A member's GitHub account is separate from their Renown identity. Members connect GitHub in **Settings → GitHub** ([GitHub spec](08-github-sync.md#authentication)). The owner records the GitHub login on their `MemberProfile` (`setMemberGitHub`), which maps GitHub assignees and comment authors to members.

## Acceptance criteria

Criteria about guests, restricted projects and denied operations don't apply to a release in trusted-team mode; criterion 14 replaces them.

1. [M0] Redirect sign-in yields an `address` and display data in `useRenownAuth`, and the credential renews before expiry in a clock-advanced test.
2. [M0] A first run with no network shows "Sign-in needs a connection once" and creates nothing. After one online sign-in, the desktop restarts with no network and Connect starts signed in; an edit made in Connect with no online edit before it is kept across a reload and accepted by the local Switchboard, and once Renown is back the two hold the same drive with no dead letter on either side.
3. [M1] First run with **This device only** calls `createAccount` and then `createWorkspace` on the local Switchboard, and ends with the caller as the only address in the `owners` roster and one membership in the account document.
4. [M1] `createProject` and `setProjectKey` called by an address that is not an owner or admin are refused, and a roster operation signed by a member's key admits nobody.
5. [M8] Changing a member's role is one `setRole` call and one roster operation signed by the bot. Within one roster sync the permission tables and every restricted roster reflect it, and an admin demoted to member loses access to restricted drives they weren't invited to.
6. [M8] `setRole` and `removeMember` refuse a change that leaves no owner, and refuse an admin who changes or removes an owner.
7. [M4] A revoked agent key's next MCP call, GraphQL query and sync push are refused; its past operations keep their attribution.
8. [M8] A guest can `ADD_COMMENT`, `ADD_REACTION` and `WATCH` themselves and is denied `SET_TITLE`, `INIT_ISSUE` and `ADD_ATTACHMENT`. The UI refuses `UNWATCH` of another address to anyone below admin.
9. [M8] A member outside a restricted project cannot read its drive, sees its issues nowhere, and `resolveRef` of its keys returns `NOT_FOUND`.
10. [M8] An invite link admits exactly one acceptance by default, expires after 7 days, and a revoked link is refused; only the token's hash is stored. A second `acceptInvite` by the same address counts no use.
11. [M8] When `acceptInvite` succeeds and `addMembership` fails, the next start of that Connect adds the membership from `myMemberships`, and the workspace appears once.
12. [M8] Sign out device makes that device's Switchboard fail to sync with every reachable owner at once, and an owner that was offline refuses it after the next start of any of the account's Connects.
13. [M8] After `removeMember`, the removed member's Connect shows "You no longer have access to Acme" and its device deletes the replica. After `deleteWorkspace`, a member's Connect shows "Acme was deleted". After `leaveWorkspace`, the account document has `leftAt` set and the last owner was refused.
14. [M8] In trusted-team mode, the mutations and the UI refuse admin-only actions to members, invites offer no guest role, `createProject` refuses `restricted: true`, Settings → Members shows the advisory banner, and no address other than the local user or an operator is in `ADMINS`.
15. [M8] Changing home to a hosted Switchboard whose `ISSUEYARD_ALLOWED_ACCOUNTS` doesn't list the address is refused by its `createAccount` and changes nothing. After a successful change, the old home answers `addMembership` with `NOT_HOME`, and a second device that still points at the old home follows `homeUrl` at its next start.
16. [M8] **Move workspace to a cloud home** is offered only to an owner on the desktop that owns the workspace. After the move, the desktop syncs the workspace as a replica and dispatches no bot operation to it.
17. [M1] An issue a member's Connect creates offline carries the issue template from its creating operation. After it syncs, the owner's bot adopts it before any other `auth` operation, and a later `SET_GRANT` by the bot leaves the same policy and state on the Switchboard and on every peer.
18. [M1] An issue a raw client creates with another policy, or with the member's key as `creator`, is not adopted, appears in no list, search or view, is recorded as quarantined in the index, and can be deleted by an admin. The same issue created with the template is listed.
19. [M1] An issue created with the previous template version, from a fixture, is adopted and then carries the current template.
20. [M0] Offline, the local Switchboard refuses the bearer token of a key it never verified online, and its read model returns no credential for that key, even when Renown holds one for the same address.
21. [M0] After one online sign-in and the host key's approval, the desktop restarts with no network; an operation the local Switchboard then signs as the bot, on a drive Connect created and synced, is applied in Connect while still offline, with no dead letter on either side, and once Renown is back the two hold the same drive.
22. [M9] A first run asks for a name before the first workspace and saves it with `setAccountName`, and the creator's `MemberProfile` in the new workspace carries that name and a handle derived from it. An account with no name that opens a workspace is sent to the name step first. A new name reaches each workspace through `setMemberName`, which replaces a handle only when it is the address stand-in and writes nothing when the profile already has the name, and an owner that can't be reached gets it at the next start.
23. [M9] `acceptInvite` with the account's name writes it to the invitee's `MemberProfile` with a handle derived from it, and an account without a name is asked for one before it joins.
24. [M9] When the credential runs out with the app open, the login page replaces the app on the same URL, and a desktop sign-in brings back an open dialog with its typed text. A start after the expiry, and one after a sign-out, shows the login page without showing the app first, and signing in opens the page of the URL (`tests/e2e/desktop/session-expiry.e2e.ts`).

## Later

- Sign-in with email or Google (Renown's Privy adapter) and in-page wallet sign-in (the RainbowKit adapter), and with them credentials stored through the home Switchboard (Q32).
- Custom roles (permission matrix).
- Agents with their own Renown address and role.
- SSO, SCIM and an audit log export.
- Moving a workspace from a cloud home to a desktop, or between two hosted Switchboards.
- More than one account per desktop install.
