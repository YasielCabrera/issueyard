// Strings of the invitation screens (owner: lane L2). A key lives in one area file only (areas.test.ts).
export const invitesStrings = {
  "invites.page.title": "Join {workspace}",
  "invites.page.loading": "Checking the invitation…",
  "invites.page.invitedBy": "{inviter} invited you as {role}.",
  "invites.page.invitedAs": "You are invited as {role}.",
  "invites.page.signIn": "Sign in with Renown",
  "invites.page.signInBody": "Sign in to accept this invitation.",
  "invites.page.accept": "Accept invitation",
  "invites.page.accepting": "Joining…",
  "invites.page.desktop": "Open in the desktop app",
  "invites.page.retry": "Try again",
  "invites.page.noSwitchboard.title": "This page can't reach a Switchboard",
  "invites.page.noSwitchboard.body":
    "Open the invitation link from the browser the inviter sent it for, or ask for a new one.",
  "invites.page.noAccount.title": "Set up your account first",
  "invites.page.noAccount.body":
    "Your account has no home yet. Finish the first run, then open the link again.",
  "invites.page.noAccount.action": "Set up your account",
  "invites.page.state.expired.title": "This invitation has expired",
  "invites.page.state.expired.body":
    "Ask the person who invited you for a new link.",
  "invites.page.state.spent.title": "This invitation was already used",
  "invites.page.state.spent.body":
    "Ask the person who invited you for a new link.",
  "invites.page.state.revoked.title": "This invitation isn't valid",
  "invites.page.state.revoked.body":
    "The link was revoked, or it doesn't belong to this Switchboard.",
  "invites.owner.title": "Contact this Switchboard?",
  "invites.owner.body":
    "This invitation asks the app to contact {owner} and to show you who invited you. Nothing is sent until you continue.",
  "invites.owner.continue": "Continue",
  "invites.owner.invalid.title": "This invitation names an unsafe address",
  "invites.owner.invalid.body":
    "The app only contacts an https address or this computer. Ask for a new link.",

  "invites.settings.description":
    "Links that let people join this workspace. A link works once unless you allow more uses.",
  "invites.settings.desktopOwned":
    "Move this workspace to a cloud home to invite people.",
  "invites.settings.adminsOnly": "Only admins and owners manage invitations.",
  "invites.settings.list": "Invite links",
  "invites.settings.empty": "No invite links yet.",
  "invites.settings.create": "Create invite",
  "invites.settings.loadFailed": "The invite links couldn't be loaded.",
  "invites.column.role": "Role",
  "invites.column.projects": "Restricted projects",
  "invites.column.expires": "Expires",
  "invites.column.createdBy": "Created by",
  "invites.column.uses": "Uses",
  "invites.column.state": "State",
  "invites.state.valid": "Valid",
  "invites.state.expired": "Expired",
  "invites.state.spent": "Spent",
  "invites.state.revoked": "Revoked",
  "invites.projects.none": "None",
  "invites.uses": "{uses} of {max}",
  "invites.revoke": "Revoke",
  "invites.revoke.label": "Revoke the {role} invite",

  "invites.dialog.title": "Create an invite link",
  "invites.dialog.description":
    "Anyone with the link can join with the role you choose.",
  "invites.dialog.role": "Role",
  "invites.dialog.projects": "Restricted projects",
  "invites.dialog.projectsHint": "They can read these on top of their role.",
  "invites.dialog.expires": "Expires after (days)",
  "invites.dialog.maxUses": "Number of uses",
  "invites.dialog.submit": "Create link",
  "invites.dialog.cancel": "Cancel",
  "invites.dialog.created": "Copy the link now. It isn't shown again.",
  "invites.dialog.copy": "Copy link",
  "invites.dialog.copied": "Copied",
  "invites.dialog.done": "Done",

  "invites.roles.title": "What each role can do",
  "invites.roles.owner":
    "Everything, including owners, deleting the workspace and moving it.",
  "invites.roles.admin":
    "Manage members, projects, invitations and integrations.",
  "invites.roles.member":
    "Create and edit tickets, plans, comments, views and dashboards.",
  "invites.roles.guest": "Read what they can see, comment and react.",
} as const;
