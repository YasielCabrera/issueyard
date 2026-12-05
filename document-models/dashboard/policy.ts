import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/**
 * The dashboard operations by who may run them (04 "Roles as rosters"): members
 * edit, guests only read.
 */
export const dashboardOperations = {
  guest: [],
  member: [
    "INIT_DASHBOARD",
    "SET_DASHBOARD_DETAILS",
    "SET_DASHBOARD_POSITION",
    "SET_LAYOUT",
  ],
  admin: [],
  owner: [],
  bot: [],
} as const satisfies OperationClasses;

export const dashboardPolicy = (
  rosters: RosterIds,
  foundingBotAddress: string,
) => documentPolicy(dashboardOperations, rosters, foundingBotAddress);
