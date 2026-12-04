import { planModel } from "./definition.js";
import { planComments } from "./modules/comments.js";
import { planContent } from "./modules/content.js";

export const planV1 = planModel.version({
  modules: [planContent, planComments],
});
