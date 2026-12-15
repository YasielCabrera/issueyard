/** Version 2 of the Issue model: `agents` holds every agent session. */
import { issueModel } from "./definition.js";
import { issueAttachments } from "./modules/attachments.js";
import { issueComments } from "./modules/comments.js";
import { issueCore } from "./modules/core.js";
import { issueGithub } from "./modules/github.js";
import { issueLinks } from "./modules/links.js";
import { issueSystem } from "./modules/system.js";
import { issueWatchers } from "./modules/watchers.js";

export const issueV2 = issueModel.version({
  modules: [
    issueCore,
    issueComments,
    issueLinks,
    issueAttachments,
    issueWatchers,
    issueGithub,
    issueSystem,
  ],
});
