/** Version 2 of the Account model: version 1 and the device operations (M8). */
import { accountModel } from "./definition.js";
import { accountDevices } from "./modules/devices.js";
import { accountPreferences } from "./modules/preferences.js";
import { accountRegistry } from "./modules/registry.js";

export const accountV2 = accountModel.version({
  modules: [accountRegistry, accountPreferences, accountDevices],
});
