/** Version 1 of the Project model: details, statuses, labels, cycles (09), repositories and system operations. */
import { projectModel } from "./definition.js";
import { projectCycles } from "./modules/cycles.js";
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
    projectCycles,
    projectRepositories,
    projectSystem,
  ],
});
