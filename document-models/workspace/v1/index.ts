/**
 * Version 1 of the Workspace model. The GitHub connection operations (M3, 08)
 * arrive with that milestone, in their own module.
 */
import { workspaceModel } from "./definition.js";
import { workspaceAgents } from "./modules/agents.js";
import { workspaceDetails } from "./modules/details.js";
import { workspaceMembers } from "./modules/members.js";
import { workspaceProjects } from "./modules/projects.js";

export const workspaceV1 = workspaceModel.version({
  modules: [
    workspaceDetails,
    workspaceProjects,
    workspaceMembers,
    workspaceAgents,
  ],
});
