// Strings of the device list screens (owner: lane L4). A key lives in one area file only (areas.test.ts).
export const devicesStrings = {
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
    "Sign-out hasn't reached {hosts} yet. It is sent again the next time ticket-landia starts.",
  "devices.signOut.done": "{label} was signed out.",
  "devices.signOut.offline": "Connect to {host} to sign out a device.",
} as const;
