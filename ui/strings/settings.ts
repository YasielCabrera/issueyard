// Workspace, account and project settings (12 §5.9), and creating a project.
export const settingsStrings = {
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.save": "Save",
  "common.add": "Add",
  "common.close": "Close",
  "common.none": "None",
  "common.off": "Off",

  "role.owner": "Owner",
  "role.admin": "Admin",
  "role.member": "Member",
  "role.guest": "Guest",
  "role.former": "Former member",

  "settings.back": "Back to {name}",
  "settings.scope.workspace": "Workspace",
  "settings.scope.account": "Account",
  "settings.scope.project": "Project {key}",
  "settings.saving": "Saving…",
  "settings.saved": "Saved",
  "settings.retry": "Retry",
  "settings.adminsOnly": "Only owners and admins can change these settings.",

  "settings.workspace.general.description":
    "The workspace's name, slug and look.",
  "settings.workspace.details": "Workspace",
  "settings.workspace.name": "Name",
  "settings.workspace.slug": "Slug",
  "settings.workspace.slug.description":
    "Changing it arrives with cloud homes.",
  "settings.workspace.appearance": "Icon and color",
  "settings.workspace.appearance.description":
    "One or two characters on the workspace color, or an uploaded logo.",
  "settings.workspace.color": "Workspace color",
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

  "settings.account.preferences.description":
    "How you appear to the people you work with, and the preferences that follow your account to every device.",
  "settings.account.profile": "Profile",
  "settings.account.name": "Name",
  "settings.account.name.description":
    "Shown on issues, comments and mentions in all your workspaces.",
  "settings.account.advanced": "Advanced",
  "settings.account.wallet": "Wallet address",
  "settings.account.wallet.description":
    "Identifies your account. Teammates don't see it.",
  "settings.account.wallet.copy": "Copy",
  "settings.account.handle": "Handle in {workspace}",
  "settings.account.handle.description":
    "Unique in this workspace. Mentions and branch names use it.",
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
  "settings.account.about.description":
    "Versions, and a diagnostics file you can send yourself.",
  "settings.account.about.versions": "Versions",
  "settings.account.about.version": "This app",
  "settings.account.about.server": "Switchboard",
  "settings.account.about.minimum": "Oldest app the Switchboard accepts",
  "settings.account.about.unreachable": "Can't be reached",
  "settings.account.about.diagnostics": "Diagnostics",
  "settings.account.about.diagnostics.description":
    "Writes a file on this computer with the versions above. Nothing is sent anywhere.",
  "settings.account.about.export": "Export diagnostics",
  "settings.account.about.backup": "Backup",
  "settings.account.about.backup.description":
    "A copy of this computer's Issueyard data in a folder you choose. Pick one on another disk or in a synced folder.",
  "settings.account.about.backup.dataDir": "Data folder",
  "settings.account.about.backup.last": "Last backup",
  "settings.account.about.backup.never": "None yet",
  "settings.account.about.backup.made": "{when} · {size}",
  "settings.account.about.backup.failed": "Failed {when}: {reason}",
  "settings.account.about.backup.pending":
    "Waiting for the app to restart: {destination}",
  "settings.account.about.backup.unavailable": "Can't be read",
  "settings.account.about.backup.now": "Back up now",
  "settings.account.about.backup.confirm.title": "Back up this computer?",
  "settings.account.about.backup.confirm.restart":
    "Issueyard restarts its local server to copy the data with its stores closed, so sync and agents pause for a moment. There is {size} to copy.",
  "settings.account.about.backup.confirm.private":
    "The backup holds this app's signing key, so keep it as private as this computer. It doesn't hold the GitHub token key, which stays in this computer's keychain: restored on another computer, GitHub is connected again.",
  "settings.account.about.backup.confirm.choose": "Choose folder…",
  "settings.account.about.backup.restarting":
    "Backing up. Issueyard is restarting its local server…",
  "settings.account.about.backup.notRestarted":
    "The backup is requested, but the app couldn't restart: {reason}. It runs the next time Issueyard starts.",
  "settings.account.about.restore.open": "Restore from a folder…",
  "settings.account.about.restore.list": "Backups",
  "settings.account.about.restore.list.description":
    "The backups in the folders this app backed up into, newest first. For a backup you moved elsewhere, use Restore from a folder.",
  "settings.account.about.restore.list.empty":
    "No backups in the folders this app backed up into.",
  "settings.account.about.restore.list.backup": "{when} · {size}",
  "settings.account.about.restore.list.version": "Issueyard {version}",
  "settings.account.about.restore.list.before":
    "Data from before the restore of {when} · {size}",
  "settings.account.about.restore.list.restore": "Restore",
  "settings.account.about.restore.list.restoreLabel":
    "Restore the backup of {when}",
  "settings.account.about.restore.last": "Last restore",
  "settings.account.about.restore.made": "{when}: the backup of {backup}",
  "settings.account.about.restore.before": "The data from before is in:",
  "settings.account.about.restore.failed":
    "Failed {when}: {reason} The app kept the data it had.",
  "settings.account.about.restore.pending":
    "Waiting for the app to restart to restore: {source}",
  "settings.account.about.restore.confirm.title": "Restore from a backup?",
  "settings.account.about.restore.confirm.pick":
    "Pick the backup's folder, the one named issueyard-backup and a time. Issueyard checks it before anything changes.",
  "settings.account.about.restore.confirm.choose": "Choose backup…",
  "settings.account.about.restore.confirm.checking": "Checking the backup…",
  "settings.account.about.restore.confirm.backup":
    "The backup of {when} · {size}",
  "settings.account.about.restore.confirm.replace":
    "This computer's workspaces go back to that time: what was made since is no longer in the app. The data the app has now moves to a new folder in the data folder, and this page shows which. Issueyard restarts its local server, so sync and agents pause for a moment.",
  "settings.account.about.restore.confirm.otherKey":
    "This backup is from another computer or another data folder. Its signing key replaces this app's, so don't run Issueyard on that data again: two apps with one key sign as one bot. Each GitHub connection shows Reconnect needed until you connect it again.",
  "settings.account.about.restore.confirm.submit": "Restore and restart",
  "settings.account.about.restore.restarting":
    "Restoring. Issueyard is restarting its local server…",
  "settings.account.about.restore.notRestarted":
    "The restore is requested, but the app couldn't restart: {reason}. It runs the next time Issueyard starts.",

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
