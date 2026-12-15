// Strings of the home Switchboard settings screens (owner: lane L4). A key lives in one area file only (areas.test.ts).
export const homeStrings = {
  "home.title": "Home",
  "home.description":
    "The home is the Switchboard that keeps your account: your workspaces, devices and preferences.",
  "home.thisDeviceOnly": "This device only",
  "home.copy": "Copy home address",
  "home.change": "Change home",
  "home.change.title": "Change home",
  "home.change.body":
    "Your account, preferences and workspace list move to the new home. Your workspaces stay where they are.",
  "home.change.url": "Home Switchboard URL",
  "home.change.urlHint": "A home Switchboard is one you or your team run.",
  "home.change.invalidUrl": "Use an https address, or one on this computer.",
  "home.change.submit": "Change home",
  "home.change.working": "Moving your account…",
  "home.change.cancel": "Cancel",
  "home.change.tooOld":
    "That Switchboard needs Issueyard {minimum} or later. Update this app first.",
  "home.change.notAllowed":
    "This Switchboard doesn't accept new accounts. Ask its operator to add your address.",
  "home.change.done": "Your home is now {domain}.",
  "home.change.oldUnreachable":
    "The old home couldn't be reached, so your other devices don't know about the new one yet. Point each of them at it below.",
  "home.change.ownersUnreached":
    "{hosts} couldn't be reached. Your workspace list is checked again the next time Issueyard starts.",
  "home.offline": "Connect to {host} to change this.",
  "home.pointHere.title": "Use a different home on this computer",
  "home.pointHere.body":
    "For a computer whose old home is gone. Reload Issueyard afterwards.",
  "home.pointHere.submit": "Use this home",
  "home.pointHere.done": "Reload Issueyard to use {domain}.",
} as const;
