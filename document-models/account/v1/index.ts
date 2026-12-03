/**
 * Version 1 of the Account model. The device operations (M8) arrive with
 * their milestone.
 */
import { accountModel } from "./definition.js";
import { accountPreferences } from "./modules/preferences.js";
import { accountRegistry } from "./modules/registry.js";

export const accountV1 = accountModel.version({
  modules: [accountRegistry, accountPreferences],
});
