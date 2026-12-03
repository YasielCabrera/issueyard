// Ticket lists, second part: undo, move and delete, nested sub-tickets and
// relations, search marks, select all matching and the palette's ticket
// actions and recent tickets (06).
export const viewsActions = {
  "views.undo.changedBy": "{name} changed this ticket after you",
  "views.undo.unavailable": "This change can't be undone anymore",
  "views.undo.bulk": "Undid {done} of {total}. {rest} changed since.",
  "views.undo.nothing": "Nothing to undo",

  "views.move.menu": "Move to project…",
  "views.move.title":
    "Move {count, plural, one {# ticket} other {# tickets}} to another project",
  "views.move.description":
    "Statuses and labels map by name. Sub-tickets move with their parent.",
  "views.move.target": "Project",
  "views.move.status": "{from} → {to}",
  "views.move.statusDefault": "{from} → {to} (default)",
  "views.move.dropped": "Labels {target} doesn't have are dropped: {names}",
  "views.move.createLabels": "Create missing labels in {target}",
  "views.move.subtree":
    "{count, plural, one {# sub-ticket moves} other {# sub-tickets move}} too",
  "views.move.linked":
    "Tickets synced with GitHub stay in their repository's project. Stop tracking to move them: {keys}",
  "views.move.linkedOne":
    "Tickets synced with GitHub stay in their repository's project. Stop tracking to move it.",
  "views.move.restricted":
    "Tickets in restricted projects can't move to another project.",
  "views.move.confirm": "Move",
  "views.move.done":
    "Moved {count, plural, one {# ticket} other {# tickets}} to {target}",
  "views.move.failed": "Couldn't move {key}: {reason}",

  "views.deleteTickets.menu": "Delete…",
  "views.deleteTickets.one": "Delete {key} {title}?",
  "views.deleteTickets.many":
    "Delete {count, plural, one {# ticket} other {# tickets}}?",
  "views.deleteTickets.consequences":
    "Plans are deleted, sub-tickets lose their parent and relations to it are removed. Attachment files remain. This can't be undone.",
  "views.deleteTickets.some": "{count} of {total} can be deleted.",
  "views.deleteTickets.linked":
    "{count, plural, one {# is} other {# are}} linked to GitHub.",
  "views.deleteTickets.notYours":
    "{count, plural, one {# was} other {# were}} created by someone else.",
  "views.deleteTickets.archiveInstead": "Archive instead",
  "views.deleteTickets.confirm": "Delete",
  "views.deleteTickets.done":
    "Deleted {count, plural, one {# ticket} other {# tickets}}",
  "views.deleteTickets.failedTickets": "Couldn't delete {keys}",

  "views.tree.progress": "{done} / {total} done",
  "views.tree.open": "Show the sub-tickets of {key}",
  "views.tree.fold": "Fold the sub-tickets of {key}",
  "views.tree.showAll": "Show all {count}",
  "views.display.subTicketsCollapsed": "Start nested lists folded",
  "views.relation.blocks": "Blocks",
  "views.relation.blockedBy": "Blocked by",
  "views.relation.duplicateOf": "Duplicate of",
  "views.relation.duplicatedBy": "Duplicated by",
  "views.relation.relatedTo": "Related to",

  "views.bulk.selectMatching": "Select all {count, number} matching",
  "views.bulk.selectMatchingAll": "Select all matching",
} as const;
