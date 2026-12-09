// Issue lists, second part: undo, move and delete, nested sub-issues and
// relations, search marks, select all matching and the palette's issue
// actions and recent issues (06).
export const viewsActions = {
  "views.undo.changedBy": "{name} changed this issue after you",
  "views.undo.unavailable": "This change can't be undone anymore",
  "views.undo.bulk": "Undid {done} of {total}. {rest} changed since.",
  "views.undo.nothing": "Nothing to undo",

  "views.move.menu": "Move to project…",
  "views.move.title":
    "Move {count, plural, one {# issue} other {# issues}} to another project",
  "views.move.description":
    "Statuses and labels map by name. Sub-issues move with their parent.",
  "views.move.target": "Project",
  "views.move.status": "{from} → {to}",
  "views.move.statusDefault": "{from} → {to} (default)",
  "views.move.dropped": "Labels {target} doesn't have are dropped: {names}",
  "views.move.createLabels": "Create missing labels in {target}",
  "views.move.subtree":
    "{count, plural, one {# sub-issue moves} other {# sub-issues move}} too",
  "views.move.linked":
    "Issues synced with GitHub stay in their repository's project. Stop tracking to move them: {keys}",
  "views.move.linkedOne":
    "Issues synced with GitHub stay in their repository's project. Stop tracking to move it.",
  "views.move.restricted":
    "Issues in restricted projects can't move to another project.",
  "views.move.confirm": "Move",
  "views.move.done":
    "Moved {count, plural, one {# issue} other {# issues}} to {target}",
  "views.move.failed": "Couldn't move {key}: {reason}",

  "views.deleteIssues.menu": "Delete…",
  "views.deleteIssues.one": "Delete {key} {title}?",
  "views.deleteIssues.many":
    "Delete {count, plural, one {# issue} other {# issues}}?",
  "views.deleteIssues.consequences":
    "Plans are deleted, sub-issues lose their parent and relations to it are removed. Attachment files remain. This can't be undone.",
  "views.deleteIssues.some": "{count} of {total} can be deleted.",
  "views.deleteIssues.linked":
    "{count, plural, one {# is} other {# are}} linked to GitHub.",
  "views.deleteIssues.notYours":
    "{count, plural, one {# was} other {# were}} created by someone else.",
  "views.deleteIssues.archiveInstead": "Archive instead",
  "views.deleteIssues.confirm": "Delete",
  "views.deleteIssues.done":
    "Deleted {count, plural, one {# issue} other {# issues}}",
  "views.deleteIssues.failedIssues": "Couldn't delete {keys}",

  "views.tree.progress": "{done} / {total} done",
  "views.tree.open": "Show the sub-issues of {key}",
  "views.tree.fold": "Fold the sub-issues of {key}",
  "views.tree.showAll": "Show all {count}",
  "views.display.subIssuesCollapsed": "Start nested lists folded",
  "views.relation.blocks": "Blocks",
  "views.relation.blockedBy": "Blocked by",
  "views.relation.duplicateOf": "Duplicate of",
  "views.relation.duplicatedBy": "Duplicated by",
  "views.relation.relatedTo": "Related to",

  "views.bulk.selectMatching": "Select all {count, number} matching",
  "views.bulk.selectMatchingAll": "Select all matching",
} as const;
