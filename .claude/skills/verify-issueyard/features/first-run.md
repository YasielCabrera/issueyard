# First run and workspaces

The first run takes a signed-out desktop from the first-run page through sign-in with Renown, claims the install for that account, asks the owner to approve this device's key on Renown, and then creates the first workspace and project. Afterwards the workspace switcher lists each workspace with the user's role, creates more workspaces, and opens projects.

## Sub-features

- `first-run-signed-out` sends a signed-out visitor to the first-run page with a Renown sign-in button.
- `first-run-sign-in` signs in through Renown's redirect and returns to Connect.
- `first-run-host-key` asks for the device key's approval on Renown, then shows the create-workspace form.
- `host-key-lapse` asks the owner to approve the device's key again once its 7 days are over: a dialog at the start, a banner after Later (`tests/e2e/desktop/host-key-lapse.e2e.ts`; `lapseHostKey` in its fixture restarts a stack in that state).
- `first-run-taken` tells a second account whose install this is and keeps the owner's claim.
- `workspace-create` creates the first workspace from onboarding and opens its empty state.
- `project-create` creates the first project from the empty state and more from Settings → Projects.
- `switcher-roles` lists each workspace with the user's role and no last-active time.
- `switcher-create` creates another workspace from the switcher.
- `switcher-projects` lists a hovered workspace's projects and keeps Recently opened across a reload.
- `account-menu` shows the signed-in account's name and short address.

## How to get to it (user POV)

- Open `/` or `/onboarding` while signed out.
- Choose `t("onboarding.signIn")`, then `Sign in as <account>` on the Renown double's page.
- Choose the `t("onboarding.hostKey.approve")` link, which opens Renown in a new tab.
- Fill `t("onboarding.workspace.name")` and choose `t("onboarding.workspace.create")`.
- Choose `t("project.first.action")` in an empty workspace, or `t("project.create.open")` on `/<slug>/settings/projects`. An admin can press `B` outside text fields to open that page.
- Choose the `t("switcher.open")` button, then `t("switcher.create")` in its popover.
- Choose the `t("account.menu")` button.

## Driving it with Playwright

Preconditions:

- A stack of its own: nothing has signed in yet, and the owner has no workspace. Do not call `seedWorld` in this journey.
- A page from the file's single context (see the README).

- **Signed-out redirect.** Open the app. Run `await page.goto("/")`. `expect(page).toHaveURL(/\/onboarding$/)`, and `page.getByText(t("onboarding.where.thisDevice"))` and `page.getByRole("button", { name: t("onboarding.signIn") })` are visible.
- **Sign in.** Run `await signIn(page, "owner")`. The helper chooses `Sign in as owner` on the double and waits until the URL is back on the Connect port.
- **Host-key step.** Before approving, `page.getByRole("link", { name: t("onboarding.hostKey.approve") })` and `page.getByText(t("onboarding.hostKey.waiting"))` are visible.
- **Approve the key.** Run `await approveHostKey(page, "owner")`. A Renown tab opens, `Approve as owner` is chosen, and the heading `Approved` appears before the tab closes. `page.getByText(t("onboarding.workspace.title"))` becomes visible. `finishFirstRun(page, "owner")` does sign-in and approval together.
- **Claimed install.** Read `path.join(desktop.stack.dataDir, ".ph", "issueyard", "install.json")`. Its `address` equals `desktop.address.owner`. `desktop.renown.consoleApprovals` holds one approval for `owner`.
- **Taken install.** Open a second context and run `await signIn(other, "intruder")`. `other.getByText(t("onboarding.taken.title", { owner: shortAddress(desktop.address.owner) }))` is visible. Import `shortAddress` from `../../ui/shell/account-menu.js`.
- **Create workspace.** Run `await page.getByLabel(t("onboarding.workspace.name")).fill("Acme")` and click `page.getByRole("button", { name: t("onboarding.workspace.create") })`. `page.waitForURL(/\/acme$/)` resolves and `page.getByText(t("project.first.title"))` is visible. `onboard(page, "owner", "Acme")` does the first run and this step together.
- **Create projects.** Run `await firstProject(page, "Tracker", "IY")`. The URL ends `/acme/IY`. Run `await anotherProject(page, "acme", "Operations", "OPS")`. `Operations` appears on Settings → Projects.
- **Switcher roles.** Click `page.getByRole("button", { name: t("switcher.open") })`. In `page.getByRole("dialog")`, `locator("[data-workspace-row=acme]")` contains `t("role.owner")`, and `locator("time")` has count 0.
- **Create from switcher.** Click `t("switcher.create")` in the popover. In `page.getByRole("dialog", { name: t("switcher.createTitle") })`, fill `t("onboarding.workspace.name")` with `Beta` and click `t("onboarding.workspace.create")`. The URL ends `/beta` and `t("project.first.title")` is visible.
- **Hovered workspace's projects.** Reopen the switcher and hover `[data-workspace-row=acme]`. `popover.getByRole("region", { name: t("switcher.group.all") }).locator("[data-project-row]")` has text `[/IY/, /OPS/]`. Clicking the row lands on `/acme`.
- **Recently opened.** With more than three projects, click `[data-project-row=OPS]` in the `t("switcher.group.all")` region. The URL ends `/acme/OPS`. Reopen the switcher: the first `[data-project-row]` in `t("switcher.group.recent")` has `data-project-row="OPS"`, also after `page.reload()`.
- **Account menu.** Click `page.getByRole("button", { name: t("account.menu") }).first()`. `page.getByRole("menu")` contains `Owner` and `shortAddress(desktop.address.owner)`. Escape closes it.
- **Proof.** Screenshot the first-run page, the host-key step, the empty workspace and the open switcher. Attach `install.json` and `desktop.renown.signIns`.

## Gotchas

- The first account to sign in on a stack claims the install. Sign in `owner` before `intruder`, and give the intruder a new browser context.
- The host-key step shows once per stack. `finishFirstRun` skips it when an earlier test approved the key. To prove the step itself, use a stack of its own where nothing signed in before.
- `/onboarding` opens the workspace of an account that already has one. Onboarding screens need an account with no workspace. `seedWorld` relies on this redirect, so do not mix it with `onboard`.
- `onboard` waits for `/<name lowercased>`. Use a one-word workspace name such as `Acme`.
- The switcher lists only All up to three projects. `t("switcher.group.recent")` needs four or more.
- Recently opened is written to the account at most once a minute. Load a page that opens no project before the click, and retry the reload with `toPass({ timeout: 60_000 })`.
- The Renown double's buttons use the lowercase account name: `Sign in as owner`, `Approve as owner`. The profile name shown in the app is `Owner`.
- Locate the `t("account.menu")` button with `.first()`, as the repo's first-run test does, so a strict-mode match on more than one element cannot fail the step.
