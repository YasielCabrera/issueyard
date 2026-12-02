/**
 * Version 1 of the Workspace model. The agent operations (M4, 10) and the
 * GitHub connection operations (M3, 08) arrive with their milestones.
 */
import { workspaceModel } from "./definition.js";
import { workspaceDetails } from "./modules/details.js";
import { workspaceMembers } from "./modules/members.js";
import { workspaceProjects } from "./modules/projects.js";

export const workspaceV1 = workspaceModel.version({
  modules: [workspaceDetails, workspaceProjects, workspaceMembers],
});
