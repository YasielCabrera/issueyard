/** Agent sessions on cards, rows and the issue (05 "Agent sessions"). */
export const agentSessionStrings = {
  "agentSessions.section": "Agents",
  "agentSessions.working":
    "{count, plural, =0 {none working} other {# working}}",
  "agentSessions.finishedGroup": "Finished",
  "agentSessions.state.WORKING": "Working",
  "agentSessions.state.SILENT": "Last seen",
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
  "agentSessions.computer": "Computer",
  "agentSessions.thisComputer": "This computer",
  "agentSessions.folder": "Folder",
  "agentSessions.sessionId": "Session id",
  "agentSessions.copySessionId": "Copy session id",
  "agentSessions.copyCommand": "Copy command",
  "agentSessions.copyLink": "Copy link",
  "agentSessions.link": "Link",
  "agentSessions.command": "Command",
  "agentSessions.copyValue": "Copy {value}",
  "agentSessions.clear": "Clear",
  "agentSessions.alwaysAsk": "Always ask",
  "agentSessions.alwaysAskHint":
    "Ask how to open {tool} sessions again, instead of opening them directly",

  "agentSessions.mark.line": "{agent}: {state}",
  "agentSessions.mark.working":
    "{count, plural, one {{tools} is working} other {# agents working: {tools}}}",
  "agentSessions.mark.silent": "{agent} last seen {when}",
  "agentSessions.mark.finished": "Agent finished",

  "agentSessions.dialog.title": "Open {tool} session",
  "agentSessions.dialog.terminal": "Open in a terminal",
  "agentSessions.dialog.tool": "Open in {tool}",
  "agentSessions.dialog.browser": "Open in your browser",
  "agentSessions.dialog.goesTo": "Goes to {domain}",
  "agentSessions.dialog.elsewhere":
    "This session runs on {host}. {kind, select, link {Copy the link and open it there} other {Copy the command and run it there}} to continue.",
  "agentSessions.dialog.browserOnly":
    "Open it from the Issueyard desktop app on {host}, or {kind, select, link {copy the link and open it there} other {copy the command and run it there}}.",
  "agentSessions.dialog.unknownHost": "another computer",
  "agentSessions.dialog.cantReopen":
    "{tool} sessions can't be reopened from Issueyard.",
  "agentSessions.dialog.remember":
    "Open {tool} sessions this way without asking",
  "agentSessions.dialog.cancel": "Cancel",
  "agentSessions.dialog.showDetails": "Show details",
  "agentSessions.dialog.hideDetails": "Hide details",
  "agentSessions.opening.terminal": "Opening {tool} in a terminal…",
  "agentSessions.opening.tool": "Opening {tool}…",
  "agentSessions.opening.browser": "Opening the link in your browser…",
  "agentSessions.openFailed": "Couldn't open the session.",
} as const;
