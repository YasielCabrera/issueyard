// Every user-visible string of the app, in ICU message syntax. Components read
// them through `t()` from ./index.ts, never as literals (17 "UI strings").
export const en = {
  "app.name": "Issueyard",
  "app.version": "Issueyard {version}",

  "loading.label": "Loading Issueyard",

  "sidebar.label": "Main navigation",
  "sidebar.switcher.label": "Workspaces",
  "sidebar.nav.inbox": "Inbox",
  "sidebar.nav.myIssues": "My issues",
  "sidebar.nav.allIssues": "All issues",
  "sidebar.nav.dashboards": "Dashboards",
  "sidebar.nav.initiatives": "Initiatives",
  "sidebar.projects": "Projects",
  "sidebar.dashboards": "Dashboards",
  "sidebar.initiatives": "Initiatives",
  "sidebar.noProjects": "No projects yet",
  "sidebar.settings": "Settings",
  "sidebar.unavailable": "Available once you have a workspace",

  "sync.synced": "Synced",
  "sync.connecting": "Connecting…",
  "sync.offline": "Offline · changes saved on this device",
  "sync.signIn": "Sign in again to sync",
  "sync.github.failed":
    "{count, plural, one {GitHub sync failed in # repository} other {GitHub sync failed in # repositories}}",
  "sync.github.review": "Review repositories",

  "account.menu": "Account",
  "account.menu.attention": "Account. {status}",
  "account.signedOut": "Not signed in",
  "account.signIn": "Sign in",
  "account.signOut": "Sign out",
  "account.signInExpires": "Sign-in expires {day} at {time}",
  "account.copyAddress": "Copy wallet address",
  "account.profile": "Renown profile",
  "account.settings": "Account settings",
  "account.notifications": "Notifications",
  "account.agents": "Your agents",

  "header.toggleSidebar": "Toggle sidebar",
  "header.search": "Search or run a command…",
  "header.searchShortcut": "{mod} K",
  "header.newIssue": "New issue",
  "header.theme": "Theme",
  "header.theme.light": "Light",
  "header.theme.dark": "Dark",
  "header.theme.system": "System",

  "notFound.title": "Page not found",
  "notFound.body": "Nothing lives at this address.",
  "notFound.home": "Go home",
  "notFound.signIn.title": "Sign in to open this page",
  "notFound.signIn.body":
    "The page may belong to a workspace you’re a member of.",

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
    "After the first sign-in, Issueyard works offline.",
  "onboarding.retry": "Retry",
  "onboarding.taken.title": "This install belongs to {owner}",
  "onboarding.taken.body":
    "Sign out and sign in with that account, or reset this install to start over.",
  "onboarding.claimFailed.title": "This device couldn't be set up",
  "onboarding.claimFailed.body":
    "Try again. If it keeps failing, quit Issueyard and open it again.",
  "onboarding.restart.title": "Restart Issueyard to finish",
  "onboarding.restart.body":
    "Your account is recorded. It takes effect the next time the app starts.",
  "onboarding.hostKey.checking": "Checking this device's key…",
  "onboarding.hostKey.title": "Let this device act for you",
  "onboarding.hostKey.body":
    "Issueyard on this computer numbers your issues and makes other changes for you. Approve its key on Renown with the wallet you signed in with, {address}.",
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
  "onboarding.hostKey.failed.body":
    "Try again. If it keeps failing, quit Issueyard and open it again.",
  "onboarding.hostKey.tryAgain": "Try again",

  "login.expired.title": "Your session expired",
  "login.expired.body":
    "Sign-ins last 7 days. Sign in again to carry on where you left off.",
  "login.signedOut.title": "You're signed out",
  "login.signedOut.body": "Sign in to open your workspaces.",
  "login.offline.title": "You're offline",
  "login.offline.expired":
    "Your session expired, and signing in needs a connection. Your work is saved on this device.",
  "login.offline.signedOut":
    "Signing in needs a connection. Your work is saved on this device.",
  "login.waiting.title": "Finish signing in on Renown",
  "login.waiting.body":
    "Renown opened in your browser. Approve the sign-in with your wallet, then come back here.",
  "login.waiting.label": "Waiting for Renown",
  "login.waiting.reopen": "Open the page again",
  "login.waiting.cancel": "Cancel",
  "login.leaving.title": "Opening Renown",
  "login.leaving.body":
    "Approve the sign-in there. You come back to this page when it's done.",
  "login.unfinished": "The sign-in wasn't finished. Try again.",
  "login.other": "Use another account",
  "login.other.back": "Back",
  "login.other.title": "Sign in with another account",
  "login.other.body": "Enter the home Switchboard that account lives on.",
  "login.other.url": "Home URL",
  "login.other.url.placeholder": "https://",
  "login.backAgain": "Signed in. You're back where you left off",
  "login.signedIn": "Signed in",

  "banner.signInExpires": "Your sign-in expires {day} at {time}.",
  "banner.signInKept":
    "Renown can't extend your sign-in yet. It expires {day} at {time}; sign in again after that.",
  "banner.signInExpired": "Your sign-in has expired.",
  "banner.dismiss": "Dismiss",
  "banner.signInAgain": "Sign in again",
  "hostKey.banner":
    "Issueyard's key on this computer has expired. New issues don't get a number.",
  "hostKey.bannerAction": "Approve",
  "hostKey.title": "Approve Issueyard's key again",
  "hostKey.body":
    "Renown approves Issueyard's key on this computer for 7 days at a time, and that time is up. Until you approve it again, new issues don't get a number and agents can't be renewed.",
  "hostKey.starting": "Opening Renown…",
  "hostKey.inRenown":
    "Approve the key on the Renown page that opened. This then finishes on its own.",
  "hostKey.later": "Later",
  "hostKey.approved": "Issueyard's key is approved again.",
  "hostKey.failed": "The key wasn't approved",
  "hostKey.failed.text": "Try again. If it keeps failing, restart Issueyard.",

  "invite.title": "Invite",
  "invite.body": "Accepting invites arrives in a later milestone.",

  "screen.workspace": "Workspace",
  "screen.myIssues": "My issues",
  "screen.allIssues": "All issues",
  "screen.savedView": "Saved view",
  "screen.inbox": "Inbox",
  "screen.dashboards": "Dashboards",
  "screen.overview": "Overview",
  "screen.dashboard": "Dashboard",
  "screen.initiatives": "Initiatives",
  "screen.initiative": "Initiative",
  "screen.issue": "Issue",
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
  "settings.profile": "Your profile",
  "settings.preferences": "Preferences",
  "settings.devices": "Devices & home",
  "settings.myAgents": "Your agents",
  "settings.appearance": "Appearance",
  "settings.backup": "Backup & restore",
  "settings.about": "About",
  "settings.statuses": "Statuses",
  "settings.labels": "Labels",
  "settings.repositories": "Repositories",
  "settings.automation": "Automation",
  "settings.features": "Features",
} as const;

export type MessageKey = keyof typeof en;
