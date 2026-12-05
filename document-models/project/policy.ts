import {
  documentPolicy,
  type OperationClasses,
  type RosterIds,
} from "../shared/policy.js";

/** The project operations by who may run them (04 "Roles as rosters"). */
export const projectOperations = {
  guest: [],
  member: [
    "ADD_CYCLE",
    "UPDATE_CYCLE",
    "FINISH_CYCLE",
    "START_NEXT_CYCLE",
    "DELETE_CYCLE",
  ],
  admin: [
    "SET_PROJECT_DETAILS",
    "SET_FEATURES",
    "ARCHIVE_PROJECT",
    "RESTORE_PROJECT",
    "SET_AUTOMATION",
    "ADD_STATUS",
    "UPDATE_STATUS",
    "REORDER_STATUSES",
    "DELETE_STATUS",
    "CREATE_LABEL",
    "UPDATE_LABEL",
    "DELETE_LABEL",
    "CREATE_LABEL_GROUP",
    "UPDATE_LABEL_GROUP",
    "DELETE_LABEL_GROUP",
    "ADD_REPOSITORY",
    "UPDATE_REPOSITORY",
    "REMOVE_REPOSITORY",
  ],
  owner: [],
  bot: [
    "INIT_PROJECT",
    "SET_PROJECT_KEY",
    "RAISE_NUMBER_FLOOR",
    "SET_SYNC_STATUS",
  ],
} as const satisfies OperationClasses;

export const projectPolicy = (rosters: RosterIds, foundingBotAddress: string) =>
  documentPolicy(projectOperations, rosters, foundingBotAddress);
