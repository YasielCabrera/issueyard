// Ticket lists, second part: undo, move and delete, nested sub-tickets and
// relations, search marks, select all matching and the palette's ticket
// actions and recent tickets (06).
export const viewsActions = {
  "views.undo.changedBy": "{name} changed this ticket after you",
  "views.undo.unavailable": "This change can't be undone anymore",
  "views.undo.bulk": "Undid {done} of {total}. {rest} changed since.",
  "views.undo.nothing": "Nothing to undo",
} as const;
