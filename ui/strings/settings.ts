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
    "The workspace's name, address and look.",
  "settings.workspace.details": "Workspace",
  "settings.workspace.name": "Name",
  "settings.workspace.slug": "URL",
  "settings.workspace.slug.description":
    "Changing it arrives with cloud homes.",
  "settings.workspace.appearance": "Icon and color",
  "settings.workspace.appearance.description":
    "One or two characters on the workspace color.",
  "settings.workspace.color": "Workspace color",
  "settings.workspace.defaultProject": "Default project",
  "settings.workspace.defaultProject.description":
    "Where new tickets go from workspace views, and the project the workspace opens.",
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
    "Your handle here and the preferences that follow your account to every device.",
  "settings.account.profile": "Profile",
  "settings.account.profile.description": "How you appear in {workspace}.",
  "settings.account.handle": "Handle",
  "settings.account.handle.description":
    "Unique in this workspace. Mentions and branch names use it.",
  "settings.account.tickets": "Tickets",
  "settings.account.openMode": "Open tickets in",
  "settings.account.openMode.description":
    "A side panel over the list, or a page of their own.",
  "settings.account.openMode.panel": "Side panel",
  "settings.account.openMode.page": "Full page",
  "settings.account.activityOrder": "Activity order",
  "settings.account.activityOrder.description":
    "Where the newest activity on a ticket shows.",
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

  "project.archived": "Archived",
  "project.create.open": "New project",
  "project.create.title": "New project",
  "project.create.description": "Its key starts every ticket key, like TL-42.",
  "project.create.name": "Name",
  "project.create.key": "Key",
  "project.create.keyHint":
    "Up to 10 capital letters and digits, starting with a letter.",
  "project.create.keyReserved":
    "This key is reserved by the app. Choose another.",
  "project.create.submit": "Create project",
  "project.create.creating": "Creating…",
  "project.first.title": "Create your first project",
  "project.first.body": "Projects hold tickets, statuses and labels.",
  "project.first.action": "Create project",
} as const;
