import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/**
 * The plan operations by who may run them (07 "Permissions"). Deleting a
 * comment is author-only; the reducer compares the signer with the author,
 * because a grant can't.
 */
export const planOperations = {
  guest: ["ADD_PLAN_COMMENT", "DELETE_PLAN_COMMENT"],
  member: ["INIT_PLAN", "UPDATE_PLAN", "REOPEN_PLAN_COMMENT"],
  admin: [],
  owner: [],
  bot: ["ASSIGN_PLAN_NUMBER"],
} as const satisfies OperationClasses;

export const planPolicy = (rosters: RosterIds, foundingBotAddress: string) =>
  documentPolicy(planOperations, rosters, foundingBotAddress);
