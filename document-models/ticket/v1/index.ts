/**
 * Version 1 of the Ticket model. The github module (M3, 08) arrives with its
 * milestone.
 */
import { ticketModel } from "./definition.js";
import { ticketAttachments } from "./modules/attachments.js";
import { ticketComments } from "./modules/comments.js";
import { ticketCore } from "./modules/core.js";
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
    ticketSystem,
  ],
});
