import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/**
 * The initiative operations by who may run them (04 "Roles as rosters").
 * Editing or deleting an update is author-only; the reducer compares the
 * signer with the author, because a grant can't.
 */
export const initiativeOperations = {
  guest: [],
  member: [
    "INIT_INITIATIVE",
    "SET_INITIATIVE_TITLE",
    "SET_INITIATIVE_DESCRIPTION",
    "SET_INITIATIVE_STATUS",
    "SET_INITIATIVE_OWNER",
    "SET_INITIATIVE_PRIORITY",
    "SET_INITIATIVE_DATES",
    "ADD_INITIATIVE_PROJECT",
    "REMOVE_INITIATIVE_PROJECT",
    "ADD_INITIATIVE_UPDATE",
    "EDIT_INITIATIVE_UPDATE",
    "DELETE_INITIATIVE_UPDATE",
  ],
  admin: [],
  owner: [],
  bot: [],
} as const satisfies OperationClasses;

export const initiativePolicy = (
  rosters: RosterIds,
  foundingBotAddress: string,
) => documentPolicy(initiativeOperations, rosters, foundingBotAddress);
