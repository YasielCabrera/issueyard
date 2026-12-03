// Every user-visible string of the app, in ICU message syntax. Components read
// them through `t()` from ./index.ts, never as literals (17 "UI strings").
export const en = {
  "app.name": "ticket-landia",
  "app.version": "ticket-landia {version}",

  "loading.label": "Loading ticket-landia",

  "sidebar.label": "Main navigation",
  "sidebar.switcher.label": "Workspaces",
  "sidebar.nav.inbox": "Inbox",
  "sidebar.nav.myTickets": "My tickets",
  "sidebar.nav.allTickets": "All tickets",
  "sidebar.nav.dashboards": "Dashboards",
  "sidebar.projects": "Projects",
  "sidebar.noProjects": "No projects yet",
  "sidebar.settings": "Settings",
  "sidebar.unavailable": "Available once you have a workspace",

  "sync.synced": "Synced",

  "account.menu": "Account",
  "account.signedOut": "Not signed in",
  "account.signIn": "Sign in",
  "account.signOut": "Sign out",
  "account.copyAddress": "Copy address",
  "account.profile": "Renown profile",

  "header.toggleSidebar": "Toggle sidebar",
  "header.search": "Search or run a command…",
  "header.searchShortcut": "{mod} K",
  "header.newTicket": "New ticket",
  "header.theme": "Theme",
  "header.theme.light": "Light",
  "header.theme.dark": "Dark",
  "header.theme.system": "System",

  "notFound.title": "Page not found",
  "notFound.body": "Nothing lives at this address.",
  "notFound.home": "Go home",

  "onboarding.noWorkspace.title": "No workspace yet",
  "onboarding.noWorkspace.body": "Workspaces arrive in the next milestone.",
  "onboarding.where.label": "Where your account lives",
  "onboarding.where.thisDevice": "This device only",
  "onboarding.where.thisDevice.body":
    "Your account and workspaces stay on this computer. You can connect a home later and move a workspace to it.",
  "onboarding.signIn": "Sign in with Renown",
  "onboarding.checking": "Checking the connection…",
  "onboarding.signingIn": "Signing in…",
  "onboarding.claiming": "Setting up this device…",
  "onboarding.offline.title": "Sign-in needs a connection once",
  "onboarding.offline.body":
    "After the first sign-in, ticket-landia works offline.",
  "onboarding.retry": "Retry",
  "onboarding.taken.title": "This install belongs to {owner}",
  "onboarding.taken.body":
    "Sign out and sign in with that account, or reset this install to start over.",
  "onboarding.claimFailed.title": "This device couldn't be set up",
  "onboarding.claimFailed.body": "The local Switchboard answered: {reason}",
  "onboarding.restart.title": "Restart ticket-landia to finish",
  "onboarding.restart.body":
    "Your account is recorded. It takes effect the next time the app starts.",
  "onboarding.hostKey.checking": "Checking this device's key…",
  "onboarding.hostKey.title": "Let this device act for you",
  "onboarding.hostKey.body":
    "ticket-landia on this computer numbers your tickets and makes other changes for you. Approve its key on Renown with the wallet you signed in with, {address}.",
  "onboarding.hostKey.approve": "Approve on Renown",
  "onboarding.hostKey.waiting": "Waiting for your approval…",
  "onboarding.hostKey.startOver": "Start over",
  "onboarding.hostKey.timedOut.title": "The approval wasn't finished",
  "onboarding.hostKey.timedOut.body":
    "Renown didn't confirm this device's key in time. Open the approval again and finish it with your wallet.",
  "onboarding.hostKey.wrongAddress.title": "Approved with another wallet",
  "onboarding.hostKey.wrongAddress.body":
    "Renown approved this device's key for {other}. Approve it again with {address}, the wallet you signed in with.",
  "onboarding.hostKey.failed.title": "This device's key couldn't be approved",
  "onboarding.hostKey.failed.body": "The local Switchboard answered: {reason}",
  "onboarding.hostKey.tryAgain": "Try again",

  "banner.renewalFailed": "Your sign-in expires soon.",
  "banner.signInAgain": "Sign in again",

  "invite.title": "Invite",
  "invite.body": "Accepting invites arrives in a later milestone.",

  "screen.workspace": "Workspace",
  "screen.myTickets": "My tickets",
  "screen.allTickets": "All tickets",
  "screen.savedView": "Saved view",
  "screen.inbox": "Inbox",
  "screen.dashboards": "Dashboards",
  "screen.overview": "Overview",
  "screen.dashboard": "Dashboard",
  "screen.initiatives": "Initiatives",
  "screen.initiative": "Initiative",
  "screen.ticket": "Ticket",
  "screen.plan": "Plan",
  "screen.file": "Attachment",
  "screen.project": "Project",
  "screen.cycles": "Cycles",
  "screen.cycle": "Cycle",
  "screen.placeholder": "This screen arrives in a later milestone.",

  "settings.general": "General",
  "settings.members": "Members",
  "settings.invites": "Invites & roles",
  "settings.notifications": "Notifications",
  "settings.agents": "Agents",
  "settings.github": "GitHub",
  "settings.projects": "Projects",
  "settings.preferences": "Profile and preferences",
  "settings.desktopNotifications": "Desktop notifications",
  "settings.home": "Home",
  "settings.devices": "Devices",
  "settings.about": "About",
  "settings.statuses": "Statuses",
  "settings.labels": "Labels",
  "settings.repositories": "Repositories",
  "settings.automation": "Automation",
  "settings.features": "Features",
} as const;

export type MessageKey = keyof typeof en;
