// The strings of GitHub sync: Settings → GitHub, Project settings →
// Repositories and the ticket's GitHub entries (08 "UI").
export const githubStrings = {
  "ticket.activity.githubChanged": "GitHub: {fields} changed",
  "ticket.family.github": "GitHub",
  "github.field.title": "title",
  "github.field.description": "description",
  "github.field.status": "status",
  "github.field.labels": "labels",
  "github.field.assignees": "assignees",

  "github.settings.description":
    "Accounts this workspace syncs GitHub issues through. Tokens stay on the Switchboard.",
  "github.connections": "Connections",
  "github.connections.none": "No GitHub account is connected yet.",
  "github.connection.detail": "{kind} · added by {name}",
  "github.kind.appUser": "GitHub App",
  "github.kind.ghCli": "GitHub CLI",
  "github.kind.token": "Token",
  "github.kind.installation": "App installation",
  "github.state.connected": "Connected",
  "github.state.reconnect": "Reconnect needed",
  "github.state.rateLimited": "Rate limited until {time}",
  "github.disconnect": "Disconnect",
  "github.revoke":
    "To revoke access on GitHub too, open github.com/settings/apps/authorizations and click Revoke next to ticket-landia.",
  "github.connect": "Connect GitHub",
  "github.connect.description": "Choose how this Switchboard reaches GitHub.",
  "github.useCli": "Use GitHub CLI ({login})",
  "github.signIn": "Sign in with GitHub",
  "github.useToken": "Use a token instead",
  "github.useEnv": "Use {name} from the environment",
  "github.useStored":
    "Use {login}{count, plural, =0 {} one { (used in # workspace)} other { (used in # workspaces)}}",
  "github.paste.label": "Paste a token",
  "github.paste.permissions":
    "A fine-grained token with Issues read and write, Pull requests read and Metadata read on the repositories to sync, or a classic token with repo.",
  "github.paste.connect": "Connect",
  "github.back": "Back",
  "github.connecting": "Connecting…",
  "github.done": "Done",
  "github.cancel": "Cancel",
  "github.device.warning":
    "Only enter a code that ticket-landia showed you just now.",
  "github.device.copyAndOpen": "Copy and open",
  "github.device.waiting": "Waiting for GitHub… {minutes}:{seconds}",
  "github.device.denied": "The sign-in was declined on GitHub.",
  "github.device.expired": "The code expired. Start again.",
  "github.installations.none":
    "ticket-landia isn't installed on any account this token reaches.",
  "github.installations.install": "Install ticket-landia on GitHub",
  "github.installations.checkAgain": "Check again",

  "github.repositories.description":
    "GitHub repositories whose issues sync with this project's tickets.",
  "github.repositories.add": "Add repository",
  "github.repositories.bound":
    "{count, plural, =0 {No repositories} one {# repository} other {# repositories}}",
  "github.repositories.none": "No repository is bound to this project.",
  "github.repositories.connectFirst":
    "Connect a GitHub account in workspace settings first.",
  "github.repository.name": "{owner}/{name}",
  "github.repository.synced": "Synced {ago}",
  "github.repository.importing": "Importing {count}",
  "github.repository.openIssues":
    "{count, plural, one {# open issue} other {# open issues}}",
  "github.repository.paused": "Paused until {time} (rate limit)",
  "github.repository.syncNow": "Sync now",
  "github.repository.remove": "Remove",
  "github.repository.mode": "Mode",
  "github.repository.intake": "New issues land in",
  "github.repository.connection": "Connection",
  "github.repository.default": "Default repository",
  "github.repository.publishNew": "Publish new tickets",
  "github.needsConnection": "Needs a connection",
  "github.chooseConnection": "Choose connection",
  "github.mode.twoWay": "Two-way",
  "github.mode.import": "Import only",
  "github.mode.off": "Off",
  "github.modeSwitch.title": "Turn on two-way sync",
  "github.modeSwitch.body":
    "{count, plural, =0 {No tracked ticket differs from GitHub.} one {# tracked ticket differs from GitHub.} other {# tracked tickets differ from GitHub.}}",
  "github.modeSwitch.local": "Send local changes to GitHub",
  "github.modeSwitch.remote": "Replace local values with GitHub's",
  "github.remove.title": "Remove repository",
  "github.remove.body":
    "Its tickets stop syncing and keep their content. Nothing changes on GitHub.",
  "github.add.description":
    "Pick a repository the connection can read. Its open issues become tickets.",
  "github.add.search": "Search repositories",
  "github.add.boundElsewhere": "Bound to {key}",
  "github.add.issuesDisabled": "Issues off",
  "github.add.closedSince": "Also import issues closed since",
  "github.add.labels": "{matching} labels match, {toCreate} will be created",
  "github.add.openIssues":
    "{count, plural, one {# open issue} other {# open issues}} to import",
  "github.add.resume":
    "{count, plural, one {Resume tracking # ticket} other {Resume tracking # tickets}}",
  "github.add.import": "Import",
  "ticket.github.stateTitle": "Change the issue on GitHub?",
  "ticket.new.publish": "Publish to {repo}",
  "ticket.github.closes": "This closes {ref} on GitHub.",
  "ticket.github.reopens": "This reopens {ref} on GitHub.",
  "ticket.github.dontAsk": "Don't ask again",
  "ticket.github.stateCancel": "Cancel",
  "ticket.github.stateContinue": "Continue",
  "github.add.createLabels": "Create all now",
  "github.add.labelsCreated": "Labels created",
  "github.add.large":
    "{count, plural, other {# open issues}} will become tickets. Import all of them?",
  "github.add.importAnyway": "Import all",
  "github.modeSwitch.pending":
    "Two-way sync is waiting for an answer: send local changes or take GitHub's values.",
  "github.modeSwitch.answer": "Answer",
} as const;
