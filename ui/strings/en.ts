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
