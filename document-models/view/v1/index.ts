import { viewModel } from "./definition.js";
import { viewOperations } from "./modules/view.js";

export const viewV1 = viewModel.version({ modules: [viewOperations] });
