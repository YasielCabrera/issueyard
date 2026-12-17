# Agents and the inbox

A user pairs an MCP agent with their account from Your agents: they pick the workspaces and projects it may use and how long its key lasts, run the printed `issueyard-mcp pair` command where the agent runs, check the fingerprint, and approve on Renown. The paired agent then calls Issueyard's MCP tools with a separate access level in each workspace until it is removed there. Workspace → Agents lists the workspace's agents. The inbox lists notifications such as assignments and mentions for each member.

## Sub-features

- `agents-pair` fills the Pair agent dialog and creates a pairing code with its pair command.
- `agents-approve` matches the fingerprint the command printed and approves the agent on Renown.
- `agents-renew` renews an expired agent from its Renew button and a dialog that follows the approval in Renown, and approves the Switchboard's own key first when that expired too (`tests/e2e/desktop/agent-renew.e2e.ts`).
- `agents-projects` limits the agent to chosen projects in a workspace and widens it to all projects.
- `agents-access` sets one workspace to read-only while another keeps write access.
- `agents-remove` removes the agent from one workspace after a confirmation, where it stops, while the other keeps working.
- `agents-workspace-list` lists the paired agent on Workspace → Agents, which pairs nothing itself.
- `inbox-page` shows the inbox, its empty state, and the empty reading pane for an unknown `?item=`.
- `inbox-rows` gives another member ASSIGNED and MENTIONED rows when the owner assigns and mentions them.

## How to get to it (user POV)

- Open `/<slug>/settings/my-agents` (Account → Your agents) and choose `t("settings.agents.pair")`. The dialog first asks where the agent runs. `t("settings.agents.pairCode")` takes a code that an agent printed, or creates one with `t("settings.agents.pairNoCode.create")`.
- Run `issueyard-mcp pair <switchboard-url> --code <code>` where the agent runs.
- Open `/<slug>/settings/agents` (Workspace → Agents).
- Choose `t("sidebar.nav.inbox")` in the sidebar, or open `/<slug>/inbox`. On the inbox page, `J`/`K` or the arrows move, `Enter` opens the page, `U` toggles read, `H` snoozes and `Backspace` deletes.

## Driving it with Playwright

Preconditions:

- `onboard(page, "owner", "Acme")`, `firstProject(page, "Tracker", "IY")` and `anotherProject(page, "acme", "Website", "WEB")` have run. A second workspace `Beta` with project `OPS` comes from the switcher (see [first-run](./first-run.md)).
- A temporary config dir for the bridge, such as `mkdtempSync(path.join(tmpdir(), "iy-verify-agent-"))`, removed at the end.
- For the inbox rows: a `seedWorld` workspace with one issue, `addSecondMember` from `../../tests/harness/second-member/index.js`, `Issue` from `../../document-models/issue/index.js` and `generateId` from `document-model`.

- **Workspace list pairs nothing.** Run `await page.goto("/beta/settings/agents")`. `page.getByRole("main")` contains `t("settings.agents.description")`, and the `t("settings.agents.pair")` button has count 0.
- **Pair agent dialog.** Run `await page.goto("/acme/settings/my-agents")` and click `t("settings.agents.pair")`. In `const dialog = page.getByRole("dialog")`, click `t("settings.agents.pairCode")`, then `t("settings.agents.pairNoCode.create")`. Fill `dialog.getByLabel(t("settings.agents.label"))`. The checkboxes `Acme` and `Beta` are checked already, because the member owns both.
- **Limit projects.** In `page.getByRole("group", { name: "Acme" })`, the button `t("settings.agents.projects")` reads `t("settings.agents.projects.all")`. Click it, choose the `menuitemcheckbox` named `/^Tracker/`, and press Escape. The button reads `Tracker`.
- **Key lifetime.** Click the combobox `t("settings.agents.keyDays")` and the option `t("settings.agents.keyDays.days", { count: 90 })`. `t("settings.agents.continue")` is enabled.
- **Pairing code.** Click `t("settings.agents.continue")`. `page.getByTestId("pairing-code")` shows the code. Click `t("settings.agents.showCommand")`, and `page.getByTestId("pair-command")` reads `` `issueyard-mcp pair ${desktop.stack.switchboardUrl} --code ${code}` ``.
- **Run the bridge.** Spawn `process.execPath` with `[path.join(projectRoot, "packages/mcp-bridge/bin.mjs"), "pair", switchboardUrl, "--code", code, "--config-dir", configDir, "--poll-ms", "300"]`. Import `projectRoot` from `../../tests/desktop/stack.js`. Its stderr prints `fingerprint is <8 chars>.`.
- **Approve.** The dialog contains `t("settings.agents.request", { label, fingerprint, workspaces: "Acme and Beta" })`. Fill `t("settings.agents.fingerprint")` with the fingerprint. Click `t("settings.agents.approve")` while waiting for the new tab, click `Approve as owner` there, and wait for its heading `Approved`. The dialog contains `t("settings.agents.approved", { label })`. Close it with `t("settings.agents.renewDone")`. The bridge exits `0` with an `mcpServers.issueyard` config on stdout.
- **Call as the agent.** Run `loadConnections({ configDir })` and `AgentClient.open({ configDir }, connection, workspaceEntry)` from `../../packages/agent-client/src/index.js`. `callTool("iy_workspace_get", {})` returns `structuredContent` with the workspace's `slug`. In Acme, `iy_issue_create` with `project: "WEB"` returns `code: "not_found"`.
- **Widen, read-only, remove.** After `page.reload()`, scope to `page.getByRole("group", { name: label })` and click its button named `label` to open the row. Choose `t("settings.agents.projects.all")` for Acme. Then `iy_issue_create` in `WEB` succeeds within `toPass({ timeout: 20_000 })`. In the Beta group, open `getByLabel(t("settings.agents.access"))` and choose `t("settings.agents.access.readOnly")`. Writes in Beta return `code: "denied"` with `reason: "access_level"`. Click `t("settings.myAgents.more", { workspace: "Acme" })`, choose the menu item `t("settings.myAgents.remove")`, and confirm with `t("settings.myAgents.removeConfirm")` in the dialog. The row shows `t("settings.myAgents.removedFrom", { workspaces: "Acme" })`, Acme calls return `reason: "revoked"`, and Beta still answers.
- **Workspace list.** Run `page.goto("/beta/settings/agents")`. `page.getByTestId("agent-row")` contains the label.
- **Inbox page.** Run `page.goto("/acme/inbox")`. `page.getByRole("heading", { name: new RegExp(t("inbox.title")) })` is visible and `page.getByText(t("inbox.empty"))` shows for the owner. `page.goto("/acme/inbox?item=not-an-item")` shows `t("inbox.select.empty")`.
- **Inbox rows.** Add `intruder` as a member with `addSecondMember({ switchboardUrl, admin: owner, workspaceId, rosters, member })`. Poll the `issueyard` GraphQL query `inbox(workspaceId: $w, first: 20) { rows { type issueKey payload } }` with the member's bearer token until it answers. Execute `Issue.actions.addAssignee({ address, at })` and ``Issue.actions.addComment({ id: generateId(), body: `Over to you [@Bob](mention:${address})`, internal: false, at })`` through `window.ph.reactorClient.write.execute(issueId, "main", actions)`, as `tests/e2e/desktop/inbox.e2e.ts` does. The member's row types become `["ASSIGNED", "MENTIONED"]` with the issue's key.
- **Proof.** Screenshot the Pair agent dialog, the request with its fingerprint, Your agents after approval, and Workspace → Agents. Attach each `callTool` result and the member's inbox response.

## Gotchas

- Pairing happens only under Account → Your agents (`my-agents`). Workspace → Agents has no Pair agent button.
- The request text includes the fingerprint. Read it from the bridge's stderr before asserting `t("settings.agents.request", ...)`.
- Approval opens Renown in a new tab. Start `page.context().waitForEvent("page")` together with the click.
- Access changes reach the agent's calls after a short delay. Assert with `toPass({ timeout: 20_000 })`.
- Kill the bridge process in a `finally` block, or a failed step leaves it polling.
- `t("settings.agents.pairHere")` (Claude Code on this computer) shows only in the desktop app with its connector. The browser-driven stack does not show it.
- Pairing requests from the owner's other Tailscale devices (`agentRequest.*` strings) need Tailscale on the machine. This stack cannot raise one.
- A user's own actions never notify them, so the owner's inbox stays empty in a one-account journey. The tested path for rows is a second member whose inbox is read over GraphQL. A second signed-in browser context needs the invitation flow.
- Spec 11 (N4) says an agent's `mentioned` and `plan_ready` events still notify the human it acts for. No test covers this yet. If a journey uses it to fill the owner's inbox, report it as unverified until it passes.
- The member reaches the workspace drive only after roster sync. Poll their inbox query until it stops failing, for up to 60 s, before acting.
- Notifications run on the Switchboard. Poll the inbox for up to 90 s after the owner's write.
- Inbox single-key shortcuts ignore keys typed in inputs, text areas, editable fields and dialogs.
