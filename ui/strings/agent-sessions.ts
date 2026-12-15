/** Agent sessions on cards, rows and the issue (05 "Agent sessions"). */
export const agentSessionStrings = {
  "agentSessions.section": "Agents",
  "agentSessions.working":
    "{count, plural, =0 {none working} other {# working}}",
  "agentSessions.finishedGroup": "Finished",
  "agentSessions.state.WORKING": "Working",
  "agentSessions.state.FINISHED": "Finished",
  "agentSessions.agent": "Agent",
  "agentSessions.for": "for {person}",
  "agentSessions.revoked": "revoked",
  "agentSessions.noNote": "No note",
  "agentSessions.updated": "updated {when}",
  "agentSessions.show": "Show session details",
  "agentSessions.hide": "Hide session details",
  "agentSessions.open": "Open…",
  "agentSessions.openIn": "Open in {tool}",
  "agentSessions.trail": "What this session did",
  "agentSessions.commented": "commented: “{text}”",
  "agentSessions.thisComputer": "{host} · this computer",
  "agentSessions.otherComputer": "Another computer",
  "agentSessions.folder": "Folder",
  "agentSessions.sessionId": "Session id",
  "agentSessions.copySessionId": "Copy session id",
  "agentSessions.copyCommand": "Copy command",
  "agentSessions.copyLink": "Copy link",
  "agentSessions.copied": "Copied",
  "agentSessions.copyFailed": "Couldn't copy",
  "agentSessions.clear": "Clear",
  "agentSessions.alwaysAsk": "Always ask",
  "agentSessions.alwaysAskHint":
    "Ask how to open {tool} sessions again, instead of opening them directly",

  "agentSessions.mark.line": "{agent}: {state}",
  "agentSessions.mark.working":
    "{count, plural, one {{tools} is working} other {# agents working: {tools}}}",
  "agentSessions.mark.finished": "Agent finished",

  "agentSessions.dialog.title": "Open {tool} session",
  "agentSessions.dialog.terminal": "Open in a terminal",
  "agentSessions.dialog.terminalHint": "Runs {command} in {cwd}",
  "agentSessions.dialog.tool": "Open in {tool}",
  "agentSessions.dialog.browser": "Open in your browser",
  "agentSessions.dialog.linkHint": "Opens {url}",
  "agentSessions.dialog.elsewhere":
    "This session runs on {host}, not this computer. {kind, select, link {Open this link there:} other {Run this there:}}",
  "agentSessions.dialog.browserOnly":
    "Open it from the Issueyard desktop app on {host}, or {kind, select, link {open this link there:} other {run this there:}}",
  "agentSessions.dialog.unknownHost": "another computer",
  "agentSessions.dialog.cantReopen": "{tool} can't be reopened from Issueyard.",
  "agentSessions.dialog.remember":
    "Open {tool} sessions this way without asking",
  "agentSessions.dialog.cancel": "Cancel",
  "agentSessions.opening.terminal": "Opening {tool} in a terminal…",
  "agentSessions.opening.tool": "Opening {tool}…",
  "agentSessions.opening.browser": "Opening the link in your browser…",
  "agentSessions.openFailed": "Couldn't open the session.",
} as const;
