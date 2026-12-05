import { dashboardModel } from "./definition.js";
import { dashboardOperations } from "./modules/dashboard.js";

export const dashboardV1 = dashboardModel.version({
  modules: [dashboardOperations],
});
