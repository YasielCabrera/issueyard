// Strings of the device list screens (owner: lane L4). A key lives in one area file only (areas.test.ts).
export const devicesStrings = {
  "devices.page.description":
    "Where your account lives, and every desktop app signed in to it.",
  "devices.title": "Devices",
  "devices.description":
    "Each desktop app is a device of your account. Sign out one that is lost or no longer yours.",
  "devices.thisComputer": "This computer",
  "devices.thisDevice": "This device",
  "devices.empty":
    "No devices yet. The desktop apps you sign in on appear here.",
  "devices.registered": "Added {date}",
  "devices.lastSeen": "Last seen {date}",
  "devices.neverSeen": "Not seen yet",
  "devices.revoked": "Signed out {date}",
  "devices.signOut": "Sign out device",
  "devices.signOut.title": "Sign out {label}?",
  "devices.signOut.body":
    "{label} stops syncing with every server of your account right away, and keeps only what it already holds.",
  "devices.signOut.cancel": "Cancel",
  "devices.signOut.working": "Signing out…",
  "devices.signOut.unreached":
    "Sign-out hasn't reached {hosts} yet. It is sent again the next time Issueyard starts.",
  "devices.signOut.done": "{label} was signed out.",
  "devices.signOut.offline": "Connect to {host} to sign out a device.",
  "upgrades.title":
    "{kind, select, issue {Issues waiting to upgrade} other {Documents waiting to upgrade ({type})}}",
  "upgrades.description":
    "{kind, select, issue {{count, plural, one {# issue of this workspace still uses an older format. It upgrades on its own once every device below runs Issueyard {release} or later.} other {# issues of this workspace still use an older format. They upgrade on their own once every device below runs Issueyard {release} or later.}}} other {{count, plural, one {# document of this workspace still uses an older format. It upgrades on its own once every device below runs Issueyard {release} or later.} other {# documents of this workspace still use an older format. They upgrade on their own once every device below runs Issueyard {release} or later.}}}}",
  "upgrades.description.unblocked":
    "{kind, select, issue {{count, plural, one {# issue of this workspace still uses an older format. Every device can read the new one, so it upgrades on its own.} other {# issues of this workspace still use an older format. Every device can read the new one, so they upgrade on their own.}}} other {{count, plural, one {# document of this workspace still uses an older format. Every device can read the new one, so it upgrades on its own.} other {# documents of this workspace still use an older format. Every device can read the new one, so they upgrade on their own.}}}}",
  "upgrades.failed":
    "{kind, select, issue {{count, plural, one {# issue didn't upgrade the last time Issueyard tried.} other {# issues didn't upgrade the last time Issueyard tried.}}} other {{count, plural, one {# document didn't upgrade the last time Issueyard tried.} other {# documents didn't upgrade the last time Issueyard tried.}}}}",
  "upgrades.status.title": "Document upgrades",
  "upgrades.loading": "Checking for documents that wait to upgrade…",
  "upgrades.offline": "This needs a connection to {host}.",
  "upgrades.loadFailed":
    "Issueyard couldn't check for documents that wait to upgrade.",
  "upgrades.retry": "Try again",
  "upgrades.column.device": "Device",
  "upgrades.column.member": "Member",
  "upgrades.column.version": "Version",
  "upgrades.version.none": "Not reported",
  "upgrades.now": "Upgrade now",
  "upgrades.now.description":
    "{kind, select, issue {{count, plural, one {Upgrades it now instead of waiting for the next try.} other {Upgrades them now instead of waiting for the next try.}}} other {{count, plural, one {Upgrades it now instead of waiting for the next try.} other {Upgrades them now instead of waiting for the next try.}}}}",
  "upgrades.force": "Upgrade anyway",
  "upgrades.force.description":
    "{kind, select, issue {{count, plural, one {The devices above can't open the issue after it upgrades, until they update.} other {The devices above can't open the issues after they upgrade, until they update.}}} other {{count, plural, one {The devices above can't open the document after it upgrades, until they update.} other {The devices above can't open the documents after they upgrade, until they update.}}}}",
  "upgrades.force.title": "Upgrade anyway?",
  "upgrades.force.body":
    "{kind, select, issue {{count, plural, one {This issue won't open on {devices} until Issueyard {release} or later runs there. This can't be undone.} other {These # issues won't open on {devices} until Issueyard {release} or later runs there. This can't be undone.}}} other {{count, plural, one {This document won't open on {devices} until Issueyard {release} or later runs there. This can't be undone.} other {These # documents won't open on {devices} until Issueyard {release} or later runs there. This can't be undone.}}}}",
  "upgrades.force.partial":
    "{upgraded} upgraded, {failed} failed. Issueyard kept the ones that failed as they were.",
  "upgrades.force.working": "Upgrading…",
} as const;
