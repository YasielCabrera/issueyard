import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/**
 * The view operations by who may run them (04 "Roles as rosters"). A private
 * view's owner rule compares the signer with `ownerAddress` in the reducer,
 * because a grant can't express it.
 */
export const viewOperations = {
  guest: [],
  member: [
    "INIT_VIEW",
    "SET_VIEW_NAME",
    "SET_VIEW_ICON",
    "SET_VIEW_LAYOUT",
    "SET_VIEW_FILTERS",
    "SET_VIEW_DISPLAY",
    "SET_VIEW_POSITION",
    "SHARE_VIEW",
  ],
  admin: [],
  owner: [],
  bot: [],
} as const satisfies OperationClasses;

export const viewPolicy = (rosters: RosterIds, foundingBotAddress: string) =>
  documentPolicy(viewOperations, rosters, foundingBotAddress);
