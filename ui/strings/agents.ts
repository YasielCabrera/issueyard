/** Settings → Agents and the pairing dialog (10 "Pairing", "Expiry and revocation"). */
export const agentStrings = {
  "settings.agents.description":
    "Agents act for a member with a key of their own. Pair one machine per workspace with ticket-landia-mcp.",
  "settings.agents.list": "Your workspace's agents",
  "settings.agents.empty": "No agent is paired with this workspace.",
  "settings.agents.authorize": "Authorize agent",
  "settings.agents.label": "Label",
  "settings.agents.labelHint":
    "Where the agent runs, such as Claude Code on alice-laptop.",
  "settings.agents.access": "Access",
  "settings.agents.access.readOnly": "Read-only",
  "settings.agents.access.tickets": "Tickets",
  "settings.agents.project": "Default project",
  "settings.agents.project.none": "None",
  "settings.agents.github": "May post to GitHub",
  "settings.agents.githubHint":
    "Off keeps the agent's comments and edits of synced tickets inside ticket-landia.",
  "settings.agents.create": "Create pairing code",
  "settings.agents.cancel": "Cancel",
  "settings.agents.code": "Pairing code",
  "settings.agents.command":
    "Run this where the agent runs, then type the code:",
  "settings.agents.pairCommand":
    "npx ticket-landia-mcp pair {server} --workspace {slug}",
  "settings.agents.waiting": "Waiting for the command to run…",
  "settings.agents.request":
    "{label} (…{fingerprint}) wants to act for you in {workspace}.",
  "settings.agents.fingerprint": "Fingerprint the command printed",
  "settings.agents.fingerprintHint":
    "Type the 8 characters the command printed. Approve only when they match.",
  "settings.agents.approve": "Approve",
  "settings.agents.approving":
    "Approve the key in Renown, then come back here…",
  "settings.agents.reject": "Reject",
  "settings.agents.approved": "{label} can now act for you.",
  "settings.agents.rejected": "The pairing was rejected.",
  "settings.agents.expired": "The pairing code expired. Create a new one.",
  "settings.agents.offline": "Authorizing an agent needs a connection.",
  "settings.agents.for": "For {name}",
  "settings.agents.lastUsed": "Last call {when}",
  "settings.agents.neverUsed": "No call yet",
  "settings.agents.expires": "Expires {when}",
  "settings.agents.revoked": "Revoked",
  "settings.agents.renew": "Renew",
  "settings.agents.revoke": "Revoke",
} as const;
