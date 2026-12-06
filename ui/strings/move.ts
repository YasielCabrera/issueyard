// Strings of the workspace move screens (owner: lane L7b). A key lives in one area file only (areas.test.ts).
export const moveStrings = {
  "move.title": "Move workspace to a cloud home",
  "move.description":
    "Hand {name} to {home}, so your team can reach it and you can use it from other devices. This can't be undone once you confirm the last step.",
  "move.open": "Move workspace",
  "move.dialog.title": "Move {name} to {home}?",
  "move.dialog.carries":
    "The tickets, plans, comments and attachments move with the workspace. Ticket numbers stay as they are.",
  "move.dialog.reconnect":
    "GitHub connections must be connected again, and agents must be paired again. Tokens never leave the server they were given to.",
  "move.dialog.start": "Start the move",
  "move.dialog.cancel": "Cancel",
  "move.dialog.close": "Close",
  "move.step.prepare": "Reserving {slug} on {home}…",
  "move.step.freeze": "Pausing this computer's jobs for the workspace…",
  "move.step.copy": "Copying the workspace to {home}…",
  "move.step.handover": "Handing the workspace to {home}…",
  "move.step.finalize": "{home} is taking over…",
  "move.confirm.title": "Hand the workspace over?",
  "move.confirm.body":
    "{home} holds a full copy. The next step makes it the owner, and you can't cancel after it.",
  "move.confirm.go": "Hand over",
  "move.done": "{name} lives on {home} now. This computer keeps a copy.",
  "move.done.next":
    "Reconnect GitHub in Settings → GitHub and pair your agents again in Settings → Agents.",
  "move.cancelled": "The move was cancelled. {name} stays on this computer.",
  "move.failed": "The move stopped: {reason}",
  "move.failed.cancel":
    "You can cancel the move while the workspace is still on this computer.",
  "move.final":
    "{home} owns the workspace now, so the move can't be cancelled. It finishes when you try again.",
  "move.retry": "Try again",
} as const;
