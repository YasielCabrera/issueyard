/** Account → Your agents, Workspace → Agents and pairing (10 "Pairing", "Expiry and revocation"). */
export const agentStrings = {
  "settings.agents.description":
    "Agents that act for members in this workspace. To pair an agent or change what it may do, go to Account → Your agents.",
  "settings.agents.list": "Your workspace's agents",
  "settings.agents.empty": "No agent is paired with this workspace.",
  "settings.agents.authorize": "Authorize agent",
  "settings.agents.label": "Label",
  "settings.agents.labelHint":
    "Where the agent runs, such as Claude Code on alice-laptop.",
  "settings.agents.access": "Access",
  "settings.agents.access.readOnly": "Read-only",
  "settings.agents.access.issues": "Issues",
  "settings.agents.projects": "Projects",
  "settings.agents.projects.all": "All projects",
  "settings.agents.projects.some": "{count} projects",
  "settings.agents.keyDays": "Key valid for",
  "settings.agents.keyDaysHint":
    "Renown signs the agent's key for this long. Renew it here when it ends.",
  "settings.agents.keyDays.day": "1 day",
  "settings.agents.keyDays.days": "{count} days",
  "settings.agents.keyDays.year": "1 year",
  "settings.agents.keyDays.custom": "Custom",
  "settings.agents.keyDays.count": "Days",
  "settings.agents.keyDays.range": "1 to {max} days",
  "settings.agents.github": "May post to GitHub",
  "settings.agents.githubHint":
    "Off keeps the agent's comments and edits of synced issues inside Issueyard.",
  "settings.agents.create": "Create pairing code",
  "settings.agents.cancel": "Cancel",
  "settings.agents.code": "Pairing code",
  "settings.agents.command":
    "Copy the command and run it where the agent runs.",
  "settings.agents.pairCommand": "{command} pair {server} --code {code}",
  "settings.agents.bridgeHint":
    "The issueyard-mcp command comes with the Issueyard desktop app.",
  "settings.agents.copy": "Copy command",
  "settings.agents.showCommand": "Show command",
  "settings.agents.hideCommand": "Hide command",
  "settings.agents.waiting": "Waiting for the command to run…",
  "settings.agents.claimWaiting": "Waiting for the agent's request…",
  "settings.agents.claim":
    "An agent started pairing with code {code}. Approve it only if you started it yourself, from a command you ran or an agent you asked to pair.",
  "settings.agents.claimServer":
    "This pairing is for {server}, but this workspace pairs agents with {here}.",
  "settings.agents.continue": "Continue",
  "settings.agents.haveCode": "I have a pairing code",
  "settings.agents.typedCode": "Pairing code",
  "settings.agents.typedCodeHint":
    "The code a terminal or an agent showed when it started pairing.",
  "settings.agents.connect": "Connect Claude Code on this computer",
  "settings.agents.connectLabel": "Claude Code on {hostname}",
  "settings.agents.connectStarting": "Starting the pairing on this computer…",
  "settings.agents.connectFinishing": "Adding Issueyard to Claude Code…",
  "settings.agents.connected":
    "Claude Code can use Issueyard now. Restart Claude Code, or run /mcp, to load it.",
  "settings.agents.connectFailed": "Claude Code wasn't connected",
  "settings.agents.connectFailed.text":
    "The setup stopped before it finished. Try again, or pair with a code instead.",
  "settings.agents.installFailed": "Issueyard wasn't added to Claude Code",
  "settings.agents.installFailed.text":
    "{label} can act for you, but Claude Code can't use it yet. Revoke it below, then connect again.",
  "settings.agents.tryAgain": "Try again",
  "settings.agents.otherKey":
    "A different key answered the pairing. Start it again.",
  "settings.agents.request":
    "{label} (…{fingerprint}) wants to act for you in {workspaces}.",
  "settings.agents.fingerprint": "Fingerprint the command printed",
  "settings.agents.fingerprintHint":
    "Type the 8 characters the command printed. Approve only when they match.",
  "settings.agents.approve": "Approve",
  "settings.agents.approving":
    "Approve the key in Renown, then come back here…",
  "settings.agents.approvingServer":
    "Issueyard's own key on this computer has expired. Approve it in Renown first…",
  "settings.agents.reject": "Reject",
  "settings.agents.approved": "{label} can now act for you.",
  "settings.agents.rejected": "The pairing was rejected.",
  "settings.agents.expired": "The pairing code expired. Create a new one.",
  "settings.agents.offline": "Authorizing an agent needs a connection.",
  "settings.agents.for": "For {name}",
  "settings.agents.lastUsed": "Last call {when}",
  "settings.agents.neverUsed": "No call yet",
  "settings.agents.expires": "Expires {when}",
  "settings.agents.ended": "Expired {when}",
  "settings.agents.revoked": "Revoked",
  "settings.agents.renew": "Renew",
  "settings.agents.renewTitle": "Renew {label}",
  "settings.agents.renewStarting": "Renewing the key…",
  "settings.agents.renewInRenown":
    "Approve the agent's key on the Renown page that opened. The renewal then finishes on its own.",
  "settings.agents.renewServer":
    "Issueyard's own key on this computer has expired too. Approve it first on the Renown page that opened. The renewal then continues on its own.",
  "settings.agents.renewedUntil": "Renewed. It can act for you until {when}.",
  "settings.agents.renewDone": "Done",
  "settings.agents.renewFailed": "The agent wasn't renewed",
  "settings.agents.renewFailed.text":
    "Try again. If it keeps failing, restart Issueyard.",
  "settings.agents.openRenown": "Open Renown again",
  "settings.agents.renownTimedOut":
    "Nobody approved the key in Renown in time. Try again.",
  "settings.agents.otherWallet":
    "The key was approved with another wallet. Try again with the wallet you signed in with.",
  "settings.agents.revoke": "Revoke",

  "settings.myAgents.description":
    "Pair an agent once, then choose what it may do in each workspace.",
  "settings.myAgents.server": "Agents pair with {server}.",
  "settings.myAgents.copyServer": "Copy server address",
  "settings.myAgents.noServer":
    "No Switchboard to pair with. Connect to one first.",
  "settings.myAgents.list": "Paired agents",
  "settings.myAgents.empty": "You haven't paired an agent yet.",
  "settings.myAgents.workspaces": "Workspaces",
  "settings.myAgents.workspacesHint":
    "The agent acts for you only in the workspaces you pick.",
  "settings.myAgents.owned": "Workspaces I own",
  "settings.myAgents.selectAll": "Select all",
  "settings.myAgents.selectNone": "Select none",
  "settings.myAgents.noWorkspaces":
    "You aren't a member of a workspace on this Switchboard.",
  "settings.myAgents.key": "Key …{fingerprint}",
  "settings.myAgents.revokeAll": "Revoke everywhere",
  "settings.myAgents.remove": "Remove",
  "settings.myAgents.removed": "Removed",
  "settings.myAgents.unknownWorkspace": "A workspace you can no longer open",
  "settings.myAgents.add": "Add to workspace",
  "settings.myAgents.loadFailed": "Your agents didn't load",
  "settings.myAgents.loadFailed.text":
    "Try again. If it keeps failing, restart Issueyard.",
  "settings.myAgents.otherMachines": "Other machines",
  "settings.myAgents.otherMachinesHint":
    "Copy the command and paste it in a terminal on another computer of your tailnet. Issueyard then asks you here to approve the agent.",
  "settings.myAgents.otherMachinesClient": "Agent to set up",
  "settings.myAgents.tailnet.unavailable":
    "Tailscale isn't running on this computer, so other machines can't reach Issueyard.",
  "settings.myAgents.tailnet.stopped":
    "Tailscale is stopped on this computer. Start it to let other machines reach Issueyard.",
  "settings.myAgents.tailnet.notServed":
    "Tailscale Serve doesn't share Issueyard yet. Share {paths} of this app's Switchboard.",
  "agentRequest.title": "{label} wants to act for you",
  "agentRequest.device": "{device} · your Tailscale device · {os}",
  "agentRequest.grant": "{access} · {projects} · {github}",
  "agentRequest.githubOn": "GitHub posting on",
  "agentRequest.githubOff": "GitHub posting off",
  "agentRequest.days": "Key valid for {days}, until {date}",
  "agentRequest.noWorkspace": "Choose a workspace the agent may work in.",
  "agentRequest.changeAccess": "Change access",
} as const;
