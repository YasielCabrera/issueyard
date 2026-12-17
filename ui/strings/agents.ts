/** Account → Your agents, Workspace → Agents and pairing (10 "Pairing", "Expiry and revocation"). */
export const agentStrings = {
  "settings.agents.description":
    "Agents that act for members in this workspace. To pair an agent or change what it may do, go to Account → Your agents.",
  "settings.agents.list": "Your workspace's agents",
  "settings.agents.empty": "No agent is paired with this workspace.",
  "settings.agents.pair": "Pair agent",
  "settings.agents.label": "Name",
  "settings.agents.labelHint":
    "Where the agent runs, such as Claude Code on alice-laptop.",
  "settings.agents.labelMissing": "Give the agent a name.",
  "settings.agents.access": "Issues and plans",
  "settings.agents.access.readOnly": "Can view",
  "settings.agents.access.readOnlyHint":
    "Reads issues and plans. Changes nothing.",
  "settings.agents.access.issues": "Can edit",
  "settings.agents.access.issuesHint":
    "Creates, changes and comments on issues and plans.",
  "settings.agents.access.separate": "Different access in each workspace",
  "settings.agents.projects": "Projects",
  "settings.agents.projects.all": "All projects",
  "settings.agents.projects.allHint": "Also projects created later.",
  "settings.agents.projects.some":
    "{count, plural, one {# project} other {# projects}}",
  "settings.agents.keyDays": "Key lasts",
  "settings.agents.keyDaysHint": "Renew it under Your agents when it ends.",
  "settings.agents.keyDays.day": "1 day",
  "settings.agents.keyDays.days": "{count} days",
  "settings.agents.keyDays.year": "1 year",
  "settings.agents.keyDays.custom": "Custom",
  "settings.agents.keyDays.count": "Days",
  "settings.agents.keyDays.range": "1 to {max} days",
  "settings.agents.github": "Post to GitHub",
  "settings.agents.githubHint":
    "Its comments and edits on synced issues appear on GitHub from your account.",
  "settings.agents.githubReadOnly":
    "An agent that can only view has nothing to post.",
  "settings.agents.cancel": "Cancel",
  "settings.agents.back": "Back",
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
  "settings.agents.typedCode": "Code the agent shows",
  "settings.agents.typedCodeWrong": "Enter the 10 characters the agent shows.",
  "settings.agents.connect": "Connect",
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
    "{label} can act for you, but Claude Code can't use it yet. Revoke it under Your agents, then connect again.",
  "settings.agents.tryAgain": "Try again",
  "settings.agents.otherKey":
    "A different key answered the pairing. Start it again.",
  "settings.agents.request":
    "{label} (…{fingerprint}) wants to act for you in {workspaces}.",
  "settings.agents.fingerprint": "Fingerprint the command printed",
  "settings.agents.fingerprintHint":
    "Approve only when these 8 characters match the ones the command printed.",
  "settings.agents.fingerprintShort": "Enter all 8 characters.",
  "settings.agents.approve": "Approve",
  "settings.agents.approveStarting": "Approving the agent…",
  "settings.agents.approving":
    "Approve the key in Renown, then come back here…",
  "settings.agents.approvingServer":
    "Issueyard's own key on this computer has expired. Approve it in Renown first…",
  "settings.agents.reject": "Reject",
  "settings.agents.approved": "{label} can now act for you.",
  "settings.agents.rejected": "The pairing was rejected.",
  "settings.agents.expired": "The pairing code expired. Create a new one.",
  "settings.agents.claimExpired":
    "The pairing code expired. Start the pairing again where the agent runs.",
  "settings.agents.newCode": "Create a new code",
  "settings.agents.offline": "Pairing an agent needs a connection.",
  "settings.agents.pairFailed": "The agent wasn't paired",
  "settings.agents.pairFailed.text":
    "Try again. If it keeps failing, restart Issueyard.",
  "settings.agents.pairWhere": "Where does the agent run?",
  "settings.agents.pairHere": "Claude Code on this computer",
  "settings.agents.pairHereHint": "Issueyard sets it up for you.",
  "settings.agents.pairOther": "Another computer",
  "settings.agents.pairOtherHint":
    "Run one command there. For Claude Code, Codex or Cursor.",
  "settings.agents.pairCode": "Use a pairing code",
  "settings.agents.pairCodeHint":
    "For any other agent, or when an agent shows you a code.",
  "settings.agents.pairOtherTitle": "Pair an agent on another computer",
  "settings.agents.pairOtherText":
    "Paste this command in a terminal on the other computer. It must be on your tailnet. Issueyard then asks you here to approve the agent.",
  "settings.agents.pairOtherWaiting": "Waiting for the agent…",
  "settings.agents.pairClient": "Agent to set up",
  "settings.agents.pairNoCode":
    "No code yet? {create} and run its command where the agent runs.",
  "settings.agents.pairNoCode.create": "Create one",
  "settings.agents.pairAccess": "Choose what it may do",
  "settings.agents.pairRun": "Run this where the agent runs",
  "settings.agents.pairClaimed": "Waiting for the agent",
  "settings.agents.pairCheck": "Check that it's your agent",
  "settings.agents.pairApproving": "Approving the agent",
  "settings.agents.pairConnecting": "Connecting Claude Code",
  "settings.agents.pairDone": "Agent paired",
  "settings.agents.for": "For {name}",
  "settings.agents.lastUsed": "Last used {when}",
  "settings.agents.neverUsed": "Not used yet",
  "settings.agents.expires": "Expires {when}",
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
  "settings.myAgents.loading": "Loading your agents",
  "settings.myAgents.empty": "No paired agents",
  "settings.myAgents.emptyHint":
    "Pair Claude Code, Codex or Cursor to let it work on your issues.",
  "settings.myAgents.summary":
    "{access, select, issues {Can edit} other {Can view}} {what} in {where}",
  "settings.myAgents.summary.issues": "issues",
  "settings.myAgents.summary.someProjects": "some projects",
  "settings.myAgents.summary.workspaces": "{count} workspaces",
  "settings.myAgents.summary.unknownWorkspace":
    "a workspace you can no longer open",
  "settings.myAgents.summary.github": "{access} · Posts to GitHub",
  "settings.myAgents.summary.different":
    "Different access in {count} workspaces",
  "settings.myAgents.workspace": "Workspace",
  "settings.myAgents.workspaces": "Workspaces",
  "settings.myAgents.selectAll": "Select all",
  "settings.myAgents.selectNone": "Select none",
  "settings.myAgents.noWorkspaces":
    "You aren't a member of a workspace on this Switchboard.",
  "settings.myAgents.key": "Key …{fingerprint}",
  "settings.myAgents.keyExpires": "Key …{fingerprint} expires {when}",
  "settings.myAgents.keyEnded": "Key …{fingerprint} expired {when}",
  "settings.myAgents.keyExpired": "Key expired",
  "settings.myAgents.more": "More for {workspace}",
  "settings.myAgents.remove": "Remove from workspace…",
  "settings.myAgents.removeTitle": "Remove from {workspace}?",
  "settings.myAgents.removeText":
    "{label} loses access to {workspace} right away. You can't add it back there later: you would pair a new agent.",
  "settings.myAgents.removeLastText":
    "{label} loses access to {workspace} right away. It works in no other workspace, so this revokes it. To use it again, you pair it again.",
  "settings.myAgents.removeConfirm": "Remove",
  "settings.myAgents.removedFrom":
    "Removed from {workspaces}. To work there again, pair a new agent.",
  "settings.myAgents.removedToast": "{label} no longer works in {workspace}.",
  "settings.myAgents.revoke": "Revoke agent",
  "settings.myAgents.revokeTitle": "Revoke {label}?",
  "settings.myAgents.revokeText":
    "It loses access to {where} right away. To use it again, you pair it again.",
  "settings.myAgents.revokeText.all": "all {count} workspaces",
  "settings.myAgents.revokedToast": "{label} is revoked.",
  "settings.myAgents.removing": "Removing…",
  "settings.myAgents.removeFailed": "The agent still has access",
  "settings.myAgents.removeFailed.text":
    "Try again. If it keeps failing, restart Issueyard.",
  "settings.myAgents.revoked": "Revoked agents ({count})",
  "settings.myAgents.unknownWorkspace": "A workspace you can no longer open",
  "settings.myAgents.add": "Add to workspace",
  "settings.myAgents.search": "Search…",
  "settings.myAgents.noMatch": "Nothing matches “{query}”.",
  "settings.myAgents.loadFailed": "Your agents didn't load",
  "settings.myAgents.loadFailed.text":
    "Try again. If it keeps failing, restart Issueyard.",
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
