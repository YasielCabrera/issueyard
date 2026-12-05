import { initiativeModel } from "./definition.js";
import { initiativeDetails } from "./modules/details.js";
import { initiativeUpdates } from "./modules/updates.js";

export const initiativeV1 = initiativeModel.version({
  modules: [initiativeDetails, initiativeUpdates],
});
