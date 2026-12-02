/**
 * Version 1 of the Project model. The repository operations and
 * `SET_SYNC_STATUS` (M3, 08) and the cycle operations (M5, 09) arrive with
 * their milestones.
 */
import { projectModel } from "./definition.js";
import { projectDetails } from "./modules/details.js";
import { projectLabels } from "./modules/labels.js";
import { projectStatuses } from "./modules/statuses.js";
import { projectSystem } from "./modules/system.js";

export const projectV1 = projectModel.version({
  modules: [projectDetails, projectStatuses, projectLabels, projectSystem],
});
