// Workspace, account and project settings (12 §5.9), and creating a project.
export const settingsStrings = {
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.save": "Save",
  "common.add": "Add",
  "common.close": "Close",
  "common.none": "None",
  "common.off": "Off",
  "common.copied": "Copied",
  "common.showDetails": "Show details",
  "common.hideDetails": "Hide details",
  "common.copyFailed": "Couldn't copy",

  "failure.details": "Error details",
  "failure.error": "Error",
  "failure.time": "Time",
  "failure.version": "Version",
  "failure.app": "Issueyard {version}",
  "failure.line": "{label}: {value}",
  "failure.copy": "Copy error details",
  "failure.copyShort": "Copy error",
  "failure.dismiss": "Dismiss",
  "failure.tryAgain": "Try again.",

  "role.owner": "Owner",
  "role.admin": "Admin",
  "role.member": "Member",
  "role.guest": "Guest",
  "role.former": "Former member",

  "settings.back": "Back to {name}",
  "settings.group.workspace": "Workspace",
  "settings.group.member": "You in {name}",
  "settings.group.account": "Account",
  "settings.group.device": "This computer",
  "settings.group.project": "Project {key}",
  "settings.cross.account":
    "Your preferences, notifications, agents and devices",
  "settings.cross.account.link": "Account settings",
  "settings.cross.workspace": "Members, projects, GitHub and agents of {name}",
  "settings.cross.workspace.link": "{name} settings",
  "settings.scope.workspace": "Everyone in {name}",
  "settings.scope.member": "Only you, in {name}",
  "settings.scope.account": "You, on every device",
  "settings.scope.device": "Only this computer",
  "settings.scope.thisWorkspace": "this workspace",
  "settings.saving": "Saving…",
  "settings.saved": "Saved",
  "settings.retry": "Retry",
  "settings.adminsOnly": "Only owners and admins can change these settings.",

  "settings.workspace.general.description":
    "The workspace's name and look, and the defaults its members start with.",
  "settings.workspace.details": "Workspace",
  "settings.workspace.name": "Name",
  "settings.workspace.slug": "Slug",
  "settings.workspace.slug.description":
    "Changing it arrives with cloud homes.",
  "settings.workspace.appearance": "Icon and color",
  "settings.workspace.appearance.description":
    "One or two characters on the workspace color, or an uploaded logo.",
  "settings.workspace.color": "Workspace color",
  "settings.workspace.memberDefaults": "Member defaults",
  "settings.workspace.memberDefaults.description":
    "Where members start. Each member can change their own auto-watch.",
  "settings.workspace.defaultProject": "Default project",
  "settings.workspace.defaultProject.description":
    "Where new issues go from workspace views, and the project the workspace opens.",
  "settings.workspace.defaultProject.none": "None",
  "settings.workspace.members.description":
    "Everyone who can open this workspace, and their role.",
  "settings.workspace.members.count":
    "{count, plural, one {# member} other {# members}}",
  "settings.workspace.members.moveToInvite":
    "Move this workspace to a cloud home to invite people.",
  "settings.workspace.projects.description":
    "Every project you can read, archived ones included.",
  "settings.workspace.projects.count":
    "{count, plural, one {# project} other {# projects}}",

  "settings.profile.title": "Your profile in {name}",
  "settings.profile.description":
    "How you appear and what you watch in {name}. Other workspaces have their own.",
  "settings.profile.group": "Profile",
  "settings.profile.handle": "Handle",
  "settings.profile.handle.description":
    "Unique in {name}. Mentions and branch names use it.",
  "settings.profile.notifications": "Notifications",

  "settings.account.preferences.description":
    "How you appear to the people you work with, and the preferences that follow your account to every device.",
  "settings.account.preferences.theme": "Theme is set on each computer.",
  "settings.account.profile": "Profile",
  "settings.account.name": "Name",
  "settings.account.name.description":
    "Shown on issues, comments and mentions in all your workspaces.",
  "settings.account.advanced": "Advanced",
  "settings.account.wallet": "Wallet address",
  "settings.account.wallet.description": "Identifies your account.",
  "settings.account.wallet.copy": "Copy",
  "settings.account.wallet.copyFailed": "Couldn't copy the wallet address.",
  "settings.account.issues": "Issues",
  "settings.account.openMode": "Open issues in",
  "settings.account.openMode.description":
    "A side panel over the list, or a page of their own.",
  "settings.account.openMode.panel": "Side panel",
  "settings.account.openMode.page": "Full page",
  "settings.account.activityOrder": "Activity order",
  "settings.account.activityOrder.description":
    "Where the newest activity on an issue shows.",
  "settings.account.activityOrder.oldest": "Oldest first",
  "settings.account.activityOrder.newest": "Newest first",
  "settings.appearance.description": "How Issueyard looks on this computer.",
  "settings.appearance.theme": "Theme",
  "settings.appearance.theme.description":
    "System follows your computer's light or dark setting.",

  "settings.account.about.description":
    "Versions, updates, and a diagnostics file you can send yourself.",
  "settings.account.about.versions": "Versions",
  "settings.account.about.version": "This app",
  "settings.account.about.server": "Switchboard",
  "settings.account.about.minimum": "Oldest app the Switchboard accepts",
  "settings.account.about.unreachable": "Can't be reached",
  "settings.account.about.diagnostics": "Diagnostics",
  "settings.account.about.diagnostics.description":
    "Writes a file on this computer with the versions above. Nothing is sent anywhere.",
  "settings.account.about.export": "Export diagnostics",
  "settings.backup.pageDescription":
    "A copy of this computer's Issueyard data in a folder you choose, and a way back to it.",
  "settings.backup.notOffered":
    "Backup and restore are in the Issueyard desktop app, for an owner of the open workspace.",
  "settings.backup.title": "Backup",
  "settings.backup.description":
    "A copy of this computer's Issueyard data in a folder you choose. Pick one on another disk or in a synced folder.",
  "settings.backup.dataDir": "Data folder",
  "settings.backup.copyPath": "Copy folder path",
  "settings.backup.in": "in {folder}",
  "settings.backup.inDataDir": "in the data folder",
  "settings.backup.last": "Last backup",
  "settings.backup.never": "None yet",
  "settings.backup.made": "{when} · {size}",
  "settings.backup.failed": "The backup of {when} failed",
  "settings.backup.failed.folder":
    "{reason} Pick another folder and back up again.",
  "settings.backup.failed.diskFull":
    "The disk ran out of space. Free some up or pick another folder, then back up again.",
  "settings.backup.failed.other":
    "Back up again. If it keeps failing, put the error details in a bug report.",
  "settings.backup.folder": "Folder",
  "settings.backup.notRequested": "The backup didn't start",
  "settings.backup.noAnswer":
    "Issueyard's local server didn't answer. Try again.",
  "settings.backup.pending":
    "Waiting for the app to restart, to back up into {destination}",
  "settings.backup.unavailable": "Can't be read",
  "settings.backup.now": "Back up now",
  "settings.backup.confirm.title": "Back up this computer?",
  "settings.backup.confirm.restart":
    "Issueyard restarts its local server to copy the data with its stores closed, so sync and agents pause for a moment. There is {size} to copy.",
  "settings.backup.confirm.private":
    "The backup holds this app's signing key, so keep it as private as this computer. It doesn't hold the GitHub token key, which stays in this computer's keychain: restored on another computer, GitHub is connected again.",
  "settings.backup.confirm.choose": "Choose folder…",
  "settings.backup.restarting":
    "Backing up. Issueyard is restarting its local server…",
  "settings.backup.notRestarted": "Issueyard couldn't restart",
  "settings.backup.notRestarted.text":
    "Your backup is ready to run. Quit Issueyard and open it again to start it.",
  "settings.restore.open": "Restore from a folder…",
  "settings.restore.list": "Backups",
  "settings.restore.list.description":
    "The backups in the folders this app backed up into, newest first. For a backup you moved elsewhere, use Restore from a folder.",
  "settings.restore.list.empty":
    "No backups in the folders this app backed up into.",
  "settings.restore.list.backup": "{when}",
  "settings.restore.list.version": "Issueyard {version}",
  "settings.restore.list.before": "Data from before the restore of {when}",
  "settings.restore.list.restore": "Restore",
  "settings.restore.list.restoreLabel": "Restore the backup of {when}",
  "settings.restore.last": "Last restore",
  "settings.restore.made": "{when}: the backup of {backup}",
  "settings.restore.before": "The data from before is in {folder}",
  "settings.restore.failed": "The restore of {when} failed",
  "settings.restore.failed.reason": "{reason} The app kept the data it had.",
  "settings.restore.failed.other":
    "The app kept the data it had. Restore again. If it keeps failing, put the error details in a bug report.",
  "settings.restore.refused": "This backup can't be restored",
  "settings.restore.notRequested": "The restore didn't start",
  "settings.restore.pending":
    "Waiting for the app to restart, to restore {source}",
  "settings.restore.confirm.title": "Restore from a backup?",
  "settings.restore.confirm.pick":
    "Pick the backup's folder, the one named issueyard-backup and a time. Issueyard checks it before anything changes.",
  "settings.restore.confirm.choose": "Choose backup…",
  "settings.restore.confirm.checking": "Checking the backup…",
  "settings.restore.confirm.backup": "The backup of {when} · {size}",
  "settings.restore.confirm.replace":
    "This computer's workspaces go back to that time: what was made since is no longer in the app. The data the app has now moves to a new folder in the data folder, and this page shows which. Issueyard restarts its local server, so sync and agents pause for a moment.",
  "settings.restore.confirm.otherKey":
    "This backup is from another computer or another data folder. Its signing key replaces this app's, so don't run Issueyard on that data again: two apps with one key sign as one bot. Each GitHub connection shows Reconnect needed until you connect it again.",
  "settings.restore.confirm.submit": "Restore and restart",
  "settings.restore.restarting":
    "Restoring. Issueyard is restarting its local server…",
  "settings.restore.notRestarted.text":
    "The restore is ready to run. Quit Issueyard and open it again to start it.",

  "settings.project.general.description": "The details of {name}.",
  "settings.project.details": "Project",
  "settings.project.name": "Name",
  "settings.project.key": "Key",
  "settings.project.key.description":
    "Starts every issue key. It can change until the first issue gets its number.",
  "settings.project.key.fixed":
    "Fixed: issues of this project already have numbers.",
  "settings.project.description": "Description",
  "settings.project.appearance": "Icon and color",
  "settings.project.color": "Project color",
  "logo.upload": "Upload logo",
  "logo.change": "Change logo",
  "logo.remove": "Remove logo",
  "logo.current": "Current logo",
  "logo.notImage":
    "{name} isn't an image. Pick a PNG, JPEG, WebP, GIF, SVG or ICO file.",
  "logo.tooLarge":
    "{name} is too large for a logo. Pick an image under 10 MiB.",
  "logo.unreadable": "{name} couldn't be read as an image.",
  "settings.project.lead": "Lead",
  "settings.project.access": "Access",
  "settings.project.access.open":
    "Every member of the workspace can read and edit this project's issues.",
  "settings.project.archive": "Archive project",
  "settings.project.archive.description":
    "An archived project is read-only and hidden from the sidebar and workspace views. Its keys still resolve.",
  "settings.project.archive.confirmTitle": "Archive {name}?",
  "settings.project.archive.confirmBody":
    "Its issues become read-only and leave All issues, My issues and search. You can restore it later.",
  "settings.project.restore": "Restore project",
  "settings.project.restore.description":
    "This project is archived. Restoring it makes it editable again.",

  "settings.project.statuses.description":
    "The workflow of this project's issues, in category order.",
  "settings.project.statuses.add": "Add a status to {category}",
  "settings.project.statuses.name": "Status name",
  "settings.project.statuses.newName": "New status",
  "settings.project.statuses.color": "Color of {name}",
  "settings.project.statuses.closeReason": "Close reason",
  "settings.project.statuses.notPlanned": "Not planned",
  "settings.project.statuses.duplicate": "Duplicate",
  "settings.project.statuses.collapsed": "Collapse {name} on boards by default",
  "settings.project.statuses.default": "Make {name} the default",
  "settings.project.statuses.defaultOf": "Default status of {category}",
  "settings.project.statuses.menu": "Actions for {name}",
  "settings.project.statuses.moveUp": "Move up",
  "settings.project.statuses.moveDown": "Move down",
  "settings.project.statuses.changeCategory": "Change category",
  "settings.project.statuses.delete.title": "Delete {name}?",
  "settings.project.statuses.delete.body":
    "{count, plural, =0 {No issue uses it.} one {# issue uses it.} other {# issues use it.}} Choose the status they move to.",
  "settings.project.statuses.delete.replacement": "Move its issues to…",
  "settings.project.statuses.delete.confirm": "Delete status",

  "settings.project.labels.description":
    "Labels of this project's issues, in their groups.",
  "settings.project.labels.newLabel": "New label",
  "settings.project.labels.newLabelName": "New label",
  "settings.project.labels.newGroup": "New group",
  "settings.project.labels.newGroupName": "New group",
  "settings.project.labels.ungrouped": "Without a group",
  "settings.project.labels.empty": "No labels yet.",
  "settings.project.labels.groupName": "Group name",
  "settings.project.labels.groupColor": "Color of {name}",
  "settings.project.labels.deleteGroup": "Delete group {name}",
  "settings.project.labels.color": "Color of {name}",
  "settings.project.labels.name": "Label name",
  "settings.project.labels.labelDescription": "Description of {name}",
  "settings.project.labels.descriptionPlaceholder": "Add a description",
  "settings.project.labels.group": "Group of {name}",
  "settings.project.labels.noGroup": "No group",
  "settings.project.labels.count":
    "{count, plural, one {# issue} other {# issues}}",
  "settings.project.labels.delete": "Delete {name}",
  "settings.project.labels.deleteTitle": "Delete {name}?",
  "settings.project.labels.deleteBody":
    "{count, plural, =0 {No issue carries it.} one {It is removed from # issue.} other {It is removed from # issues.}}",

  "settings.project.features.description":
    "Turning a feature off hides its controls. Issues keep their values.",
  "settings.project.features.subIssues": "Sub-issues",
  "settings.project.features.subIssues.description":
    "Issues can have a parent and children.",
  "settings.project.features.estimates": "Estimates",
  "settings.project.features.estimates.description":
    "Points on issues, summed in group headers.",
  "settings.project.features.cycles": "Cycles",
  "settings.project.features.cycles.description":
    "Time-boxed iterations of this project.",
  "settings.project.features.initiatives": "Initiatives",
  "settings.project.features.initiatives.description":
    "Goals that span projects.",

  "settings.project.automation.description":
    "What Issueyard changes on its own in this project.",
  "settings.project.automation.statuses": "Statuses",
  "settings.project.automation.agentStarted": "When an agent starts",
  "settings.project.automation.agentStarted.description":
    "A backlog or unstarted issue moves here.",
  "settings.project.automation.prOpened": "When a pull request opens",
  "settings.project.automation.prOpened.description":
    "A linked issue moves here.",
  "settings.project.automation.prMerged": "When a pull request merges",
  "settings.project.automation.prMerged.description":
    "An issue the pull request closes moves here.",
  "settings.project.automation.archive": "Auto-archive",
  "settings.project.automation.archive.description":
    "Days in a closed status before an issue is archived. 0 turns it off.",
  "settings.project.automation.completedDays": "Completed issues",
  "settings.project.automation.canceledDays": "Canceled issues",
  "settings.project.automation.subIssues": "Parents and sub-issues",
  "settings.project.automation.completeParent":
    "Complete the parent when its sub-issues are done",
  "settings.project.automation.completeParent.description":
    "Once every sub-issue is completed or canceled, and one is completed.",
  "settings.project.automation.closeChildren":
    "Close sub-issues when the parent closes",
  "settings.project.automation.closeChildren.description":
    "Open sub-issues move to the default status of the parent's category.",

  "project.archived": "Archived",
  "project.create.open": "New project",
  "project.create.title": "New project",
  "project.create.description": "Its key starts every issue key, like IY-42.",
  "project.create.name": "Name",
  "project.create.key": "Key",
  "project.create.keyHint":
    "Up to 10 capital letters and digits, starting with a letter.",
  "project.create.keyReserved":
    "This key is reserved by the app. Choose another.",
  "project.create.submit": "Create project",
  "project.create.creating": "Creating…",
  "project.first.title": "Create your first project",
  "project.first.body": "Projects hold issues, statuses and labels.",
  "project.first.action": "Create project",
} as const;
