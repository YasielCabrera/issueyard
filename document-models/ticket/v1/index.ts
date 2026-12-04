/** Version 1 of the Ticket model. */
import { ticketModel } from "./definition.js";
import { ticketAttachments } from "./modules/attachments.js";
import { ticketComments } from "./modules/comments.js";
import { ticketCore } from "./modules/core.js";
import { ticketGithub } from "./modules/github.js";
import { ticketLinks } from "./modules/links.js";
import { ticketSystem } from "./modules/system.js";
import { ticketWatchers } from "./modules/watchers.js";

export const ticketV1 = ticketModel.version({
  modules: [
    ticketCore,
    ticketComments,
    ticketLinks,
    ticketAttachments,
    ticketWatchers,
    ticketGithub,
    ticketSystem,
  ],
});
