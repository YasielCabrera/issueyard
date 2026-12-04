/**
 * Version 1 of the Project model. The cycle operations (M5, 09) arrive with
 * their milestone.
 */
import { projectModel } from "./definition.js";
import { projectDetails } from "./modules/details.js";
import { projectLabels } from "./modules/labels.js";
import { projectRepositories } from "./modules/repositories.js";
import { projectStatuses } from "./modules/statuses.js";
import { projectSystem } from "./modules/system.js";

export const projectV1 = projectModel.version({
  modules: [
    projectDetails,
    projectStatuses,
    projectLabels,
    projectRepositories,
    projectSystem,
  ],
});
