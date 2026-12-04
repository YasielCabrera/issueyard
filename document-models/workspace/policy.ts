import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/** The workspace operations by who may run them (04 "Roles as rosters"). */
export const workspaceOperations = {
  guest: [],
  member: [],
  admin: [
    "SET_WORKSPACE_NAME",
    "SET_WORKSPACE_APPEARANCE",
    "SET_WORKSPACE_SETTINGS",
    "REMOVE_MEMBER_PROFILE",
  ],
  owner: ["SET_SWITCHBOARD"],
  bot: [
    "INIT_WORKSPACE",
    "SET_WORKSPACE_SLUG",
    "REGISTER_PROJECT",
    "UPDATE_PROJECT_ENTRY",
    "UPSERT_MEMBER_PROFILE",
    "REGISTER_AGENT",
    "UPDATE_AGENT",
    "REVOKE_AGENT",
    "SET_MEMBER_GITHUB",
    "ADD_GITHUB_CONNECTION",
    "REMOVE_GITHUB_CONNECTION",
  ],
} as const satisfies OperationClasses;

export const workspacePolicy = (
  rosters: RosterIds,
  foundingBotAddress: string,
) => documentPolicy(workspaceOperations, rosters, foundingBotAddress);
