import { AT } from "../../../shared/testing.js";
import { projectDefaults } from "../../defaults.js";
import { ProjectV1 } from "../../index.js";

export const { actions, reducer, utils } = ProjectV1;

export const defaults = projectDefaults((name) => `status-${name}`);

export const initInput = {
  workspaceId: "workspace-1",
  key: "TL",
  name: "Ticket Landia",
  restricted: false,
  ...defaults,
  at: AT,
};

/** A project with the default statuses of 03. */
export const initialized = () =>
  reducer(utils.createDocument(), actions.initProject(initInput));
