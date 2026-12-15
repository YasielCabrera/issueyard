// The strings of GitHub sync: Settings → GitHub, Project settings →
// Repositories and the issue's GitHub entries (08 "UI").
export const githubStrings = {
  "issue.activity.githubChanged": "GitHub: {fields} changed",
  "issue.family.github": "GitHub",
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
    "To revoke access on GitHub too, open github.com/settings/apps/authorizations and click Revoke next to Issueyard.",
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
    "Only enter a code that Issueyard showed you just now.",
  "github.device.copyAndOpen": "Copy and open",
  "github.device.waiting": "Waiting for GitHub… {minutes}:{seconds}",
  "github.device.denied": "The sign-in was declined on GitHub.",
  "github.device.expired": "The code expired. Start again.",
  "github.installations.none":
    "Issueyard isn't installed on any account this token reaches.",
  "github.installations.install": "Install Issueyard on GitHub",
  "github.installations.checkAgain": "Check again",

  "github.repositories.description":
    "GitHub repositories whose GitHub issues sync with this project's issues.",
  "github.repositories.add": "Add repository",
  "github.repositories.bound":
    "{count, plural, =0 {No repositories} one {# repository} other {# repositories}}",
  "github.repositories.none": "No repository is bound to this project.",
  "github.repositories.connectFirst":
    "Connect a GitHub account in workspace settings first.",
  "github.repository.name": "{owner}/{name}",
  "github.repository.synced": "Synced {ago}",
  "github.repository.importing": "Importing {count}",
  "github.repository.openGitHubIssues":
    "{count, plural, one {# open GitHub issue} other {# open GitHub issues}}",
  "github.repository.paused": "Paused until {time} (rate limit)",
  "github.repository.syncNow": "Sync now",
  "github.repository.remove": "Remove",
  "github.repository.mode": "Mode",
  "github.repository.intake": "New GitHub issues land in",
  "github.repository.connection": "Connection",
  "github.repository.default": "Default repository",
  "github.repository.publishNew": "Publish new issues",
  "github.syncError.repository": "Repository",
  "github.syncError.action": "Reconnect",
  "github.syncError.reconnect": "GitHub stopped accepting this connection.",
  "github.syncError.reconnect.next":
    "Reconnect it in the workspace's GitHub settings to sync again.",
  "github.syncError.unreachable": "GitHub can't be reached.",
  "github.syncError.unreachable.next": "Issueyard tries again by itself.",
  "github.syncError.unreadable":
    "The repository can't be read with this connection.",
  "github.syncError.unreadable.next":
    "Check that the connection's account can open it on GitHub.",
  "github.syncError.issuesOff": "Issues are disabled on this repository.",
  "github.syncError.issuesOff.next":
    "Turn them on in the repository's settings on GitHub.",
  "github.syncError.refused": "GitHub refused the request.",
  "github.syncError.refused.next":
    "Check what the connection's token may do on GitHub.",
  "github.syncError.answered": "GitHub answered with an error.",
  "github.syncError.answered.next": "Issueyard tries again by itself.",
  "github.syncError.other": "Something unexpected stopped the sync.",
  "github.syncError.other.next":
    "Issueyard tries again by itself. If it keeps failing, the server's log says why.",
  "github.needsConnection": "Needs a connection",
  "github.chooseConnection": "Choose connection",
  "github.mode.twoWay": "Two-way",
  "github.mode.import": "Import only",
  "github.mode.off": "Off",
  "github.modeSwitch.title": "Turn on two-way sync",
  "github.modeSwitch.body":
    "{count, plural, =0 {No tracked issue differs from GitHub.} one {# tracked issue differs from GitHub.} other {# tracked issues differ from GitHub.}}",
  "github.modeSwitch.local": "Send local changes to GitHub",
  "github.modeSwitch.remote": "Replace local values with GitHub's",
  "github.remove.title": "Remove repository",
  "github.remove.body":
    "Its issues stop syncing and keep their content. Nothing changes on GitHub.",
  "github.add.description":
    "Pick a repository the connection can read. Its open GitHub issues become issues.",
  "github.add.search": "Search repositories",
  "github.add.boundElsewhere": "Bound to {key}",
  "github.add.githubIssuesDisabled": "GitHub issues off",
  "github.add.closedSince": "Also import GitHub issues closed since",
  "github.add.labels": "{matching} labels match, {toCreate} will be created",
  "github.add.openGitHubIssues":
    "{count, plural, one {# open GitHub issue} other {# open GitHub issues}} to import",
  "github.add.resume":
    "{count, plural, one {Resume tracking # issue} other {Resume tracking # issues}}",
  "github.add.import": "Import",
  "issue.github.stateTitle": "Change the issue on GitHub?",
  "issue.new.publish": "Publish to {repo}",
  "issue.github.state.open": "Open",
  "issue.github.state.closed": "Closed · {reason}",
  "issue.github.reason.completed": "completed",
  "issue.github.reason.notPlanned": "not planned",
  "issue.github.reason.duplicate": "duplicate",
  "issue.github.synced": "Synced {ago}",
  "issue.github.sending": "Sending to GitHub…",
  "issue.github.error": "Couldn't send to GitHub: {message}",
  "issue.github.held":
    "Not sent to GitHub: changed by an agent that may not post",
  "issue.github.heldAfterAgent":
    "Not sent to GitHub: closed by automation after an agent's change",
  "issue.github.send": "Send to GitHub",
  "issue.github.retry": "Retry",
  "issue.github.cancel": "Cancel",
  "issue.github.off": "Sync off",
  "issue.github.import":
    "Imported from GitHub · read-only title and description",
  "issue.github.notSyncing": "Not syncing · {reason}",
  "issue.github.stopped.USER": "tracking stopped",
  "issue.github.stopped.DELETED": "deleted on GitHub",
  "issue.github.stopped.TRANSFERRED": "transferred on GitHub",
  "issue.github.stopped.MISSING": "can't be found on GitHub",
  "issue.github.stopped.REPOSITORY_REMOVED": "repository removed",
  "issue.github.stopped.DUPLICATE_LINK":
    "another issue tracks the GitHub issue",
  "issue.github.resume": "Resume tracking",
  "issue.github.publishing": "Publishing to {repo}…",
  "issue.github.publishFailed": "Couldn't publish to {repo}: {message}",
  "issue.github.conflict.title": "Title changed here and on GitHub.",
  "issue.github.conflict.description":
    "Description changed here and on GitHub.",
  "issue.github.conflict.both":
    "Title and description changed here and on GitHub.",
  "issue.github.conflict.here": "Here",
  "issue.github.conflict.github": "On GitHub",
  "issue.github.conflict.mergedDescription": "Merged description",
  "issue.github.keepRemote": "Keep GitHub's",
  "issue.github.keepLocal": "Keep mine",
  "issue.github.merge": "Merge",
  "issue.github.saveMerge": "Save",
  "issue.github.refresh": "Refresh from GitHub",
  "issue.github.open": "Open on GitHub",
  "issue.github.stop": "Stop tracking",
  "issue.github.stopBody":
    "{ref} stays on GitHub. This issue stops syncing and won't be imported again.",
  "issue.github.publish": "Publish to GitHub",
  "issue.github.link": "Link GitHub issue",
  "issue.github.linkBody":
    "Pick a GitHub issue of this project's repositories that no issue tracks.",
  "issue.github.linkSearch": "Search GitHub issues",
  "issue.github.githubIssueNumber": "#{number}",
  "issue.github.keepWhich": "Which title and description to keep?",
  "issue.github.keepGitHub": "GitHub's",
  "issue.github.keepIssue": "This issue's",
  "issue.github.linkSubmit": "Link",
  "issue.github.unposted": "Only in Issueyard · Connect GitHub to post it",
  "issue.github.closes": "This closes {ref} on GitHub.",
  "issue.github.reopens": "This reopens {ref} on GitHub.",
  "issue.github.dontAsk": "Don't ask again",
  "issue.github.stateCancel": "Cancel",
  "issue.github.stateContinue": "Continue",
  "github.add.createLabels": "Create all now",
  "github.add.labelsCreated": "Labels created",
  "github.add.large":
    "{count, plural, other {# open GitHub issues}} will become issues. Import all of them?",
  "github.add.importAnyway": "Import all",
  "github.modeSwitch.pending":
    "Two-way sync is waiting for an answer: send local changes or take GitHub's values.",
  "github.modeSwitch.answer": "Answer",

  "github.installations.title": "App installations",
  "github.installations.description":
    "Installations of this Switchboard's GitHub App. Adding one syncs through the app, with no personal token.",
  "github.installations.empty":
    "The GitHub App has no installations yet. Install it on an organization first.",
  "github.installations.add": "Add",
  "github.installations.added": "Added",
  "github.installations.repositories":
    "{count, plural, one {# repository} other {# repositories}}",
  "github.webhook.title": "Webhook",
  "github.webhook.description":
    "Paste this payload URL into the GitHub App's settings, with the webhook secret.",
  "github.webhook.url": "Payload URL",
  "github.webhook.copy": "Copy",
  "github.webhook.copied": "Copied",
  "github.webhook.rotate": "Rotate",
  "github.webhook.rotated":
    "The old URL no longer works. Paste the new one into the app.",
  "github.webhook.lastDelivery": "Last delivery {time}",
  "github.webhook.noDelivery": "No delivery yet",

  "file.opening": "Opening the issue",
  "file.notFound.title": "Attachment not found",
  "file.notFound.body":
    "This link is wrong, or you can't read the issue it belongs to.",
  "file.unreachable.title": "Can't reach the Switchboard",
  "file.unreachable.body": "Check your connection and open the link again.",
} as const;
