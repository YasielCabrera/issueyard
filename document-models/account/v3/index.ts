/** Version 3 of the Account model: version 2 and the account's display name. */
import { accountModel } from "./definition.js";
import { accountDevices } from "./modules/devices.js";
import { accountPreferences } from "./modules/preferences.js";
import { accountProfile } from "./modules/profile.js";
import { accountRegistry } from "./modules/registry.js";

export const accountV3 = accountModel.version({
  modules: [
    accountRegistry,
    accountPreferences,
    accountDevices,
    accountProfile,
  ],
});
