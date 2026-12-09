import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/**
 * The ticket operations by who may run them (04 "Roles as rosters"). WATCH
 * and UNWATCH for another address are admin-only; a grant can't compare the
 * input with the signer, so the UI and the MCP route check that.
 */
export const ticketOperations = {
  guest: [
    "ADD_COMMENT",
    "EDIT_COMMENT",
    "DELETE_COMMENT",
    "ADD_REACTION",
    "REMOVE_REACTION",
    "WATCH",
    "UNWATCH",
  ],
  member: [
    "INIT_TICKET",
    "SET_TITLE",
    "SET_DESCRIPTION",
    "SET_STATUS",
    "SET_SORT_KEY",
    "SET_PRIORITY",
    "ADD_ASSIGNEE",
    "REMOVE_ASSIGNEE",
    "SET_AGENT",
    "CLEAR_AGENT",
    "ADD_LABEL",
    "REMOVE_LABEL",
    "SET_ESTIMATE",
    "SET_DATES",
    "SET_CYCLE",
    "SET_INITIATIVE",
    "SET_PARENT",
    "ADD_RELATION",
    "REMOVE_RELATION",
    "ARCHIVE",
    "RESTORE",
    "MOVE_TO_PROJECT",
    "ADD_LINK",
    "UPDATE_LINK_SNAPSHOT",
    "REMOVE_LINK",
    "ADD_ATTACHMENT",
    "REMOVE_ATTACHMENT",
    "LINK_GITHUB_ISSUE",
    "REQUEST_PUBLISH",
    "CANCEL_PUBLISH",
    "RESOLVE_CONFLICT",
    "STOP_TRACKING",
    "RESUME_TRACKING",
  ],
  admin: ["REDACT_COMMENT"],
  owner: [],
  bot: [
    "ASSIGN_NUMBER",
    "RENUMBER",
    "REGISTER_PLAN",
    "UNREGISTER_PLAN",
    "APPLY_REMOTE",
    "MARK_PUSHED",
    "SET_CONFLICT",
    "REPOINT_GITHUB_ISSUE",
    "IMPORT_REMOTE_COMMENT",
    "APPLY_REMOTE_COMMENT_EDIT",
    "APPLY_REMOTE_COMMENT_DELETE",
  ],
} as const satisfies OperationClasses;

export const ticketPolicy = (rosters: RosterIds, foundingBotAddress: string) =>
  documentPolicy(ticketOperations, rosters, foundingBotAddress);
