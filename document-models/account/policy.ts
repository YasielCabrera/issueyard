import {
  AUTH_LANGUAGE_VERSION,
  execute,
  read,
  type Policy,
} from "../shared/policy.js";

/**
 * The account operations by who may run them (04 "The account document").
 * The account's own address runs `SET_PREFERENCE`; the home's bot runs the
 * rest through the home's mutations.
 */
export const accountOperations = {
  account: ["SET_PREFERENCE"],
  bot: [
    "INIT_ACCOUNT",
    "SET_HOME",
    "ADD_MEMBERSHIP",
    "UPDATE_MEMBERSHIP",
    "REMOVE_MEMBERSHIP",
    "REGISTER_DEVICE",
    "TOUCH_DEVICE",
    "REVOKE_DEVICE",
    "SET_DISPLAY_NAME",
  ],
} as const;

/**
 * The template an account document is born with. It names addresses, not
 * rosters: the home drive belongs to no workspace, so there is no roster to
 * name and nothing to adopt. `homeBotAddress` is the address the home
 * Switchboard signs with; each home creates its own account document, so the
 * address never changes on one document.
 */
export const accountPolicy = (
  accountAddress: string,
  homeBotAddress: string,
): Policy => ({
  version: AUTH_LANGUAGE_VERSION,
  grants: [
    read({ address: accountAddress }, "account"),
    read({ address: homeBotAddress }, "home"),
    execute({ address: accountAddress }, "account-preferences", "global", [
      ...accountOperations.account,
    ]),
    execute({ address: homeBotAddress }, "home-everything"),
    execute({ address: homeBotAddress }, "auth-administrator", "auth"),
  ],
});
