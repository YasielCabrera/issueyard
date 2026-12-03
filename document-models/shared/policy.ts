/**
 * The policy template seam of 04 "Building and adopting a policy". Each model
 * names its operations by class in `document-models/<model>/policy.ts`, and
 * `documentPolicy` turns those classes into the grants a document is born
 * with. Adoption is the bot's job and lives outside the models.
 */
import type { PHAuthState } from "document-model";

export type Grant = PHAuthState["grants"][number];

/** The version every grant id starts with (`tl1-guests-read`). */
export const POLICY_VERSION = 1;

/**
 * The version of Powerhouse's policy language, which is what `auth.version`
 * holds. It is not the template version: Powerhouse supports 1 only, so a
 * template version written there would break every policy at the first
 * template change.
 */
export const AUTH_LANGUAGE_VERSION = 1;
const id = (name: string) => `tl${POLICY_VERSION}-${name}`;

/** The PHIDs of a workspace's five `powerhouse/reactor-group` rosters. */
export type RosterIds = {
  owners: string;
  admins: string;
  members: string;
  guests: string;
  bots: string;
};

/**
 * The global operations of one model by who may run them, as action types.
 * Each class gets the classes before it: admins run the members' operations,
 * owners the admins'. Bot-only operations are listed so tests and the
 * forged-operation check can name them; the bots roster runs everything.
 */
export type OperationClasses = {
  guest: readonly string[];
  member: readonly string[];
  admin: readonly string[];
  owner: readonly string[];
  bot: readonly string[];
};

export type Policy = { version: number; grants: Grant[] };

export const read = (principal: Grant["principal"], name: string): Grant => ({
  id: id(`${name}-read`),
  description: `${name} read`,
  effect: "allow",
  principal,
  capability: { can: "read" },
});

export const execute = (
  principal: Grant["principal"],
  name: string,
  scope?: string,
  operation?: readonly string[],
): Grant => ({
  id: id(name),
  description: name,
  effect: "allow",
  principal,
  capability: {
    can: "execute",
    ...(scope ? { scope } : {}),
    ...(operation ? { operation: [...operation] } : {}),
  },
});

/**
 * The template of 04 "Roles as rosters", from guests to bots because the last
 * applicable grant wins. A class with no operations gets no execute grant: an
 * execute grant without `operation` would allow every operation.
 */
export function documentPolicy(
  classes: OperationClasses,
  rosters: RosterIds,
  foundingBotAddress: string,
): Policy {
  const member = [...classes.guest, ...classes.member];
  const admin = [...member, ...classes.admin];
  const owner = [...admin, ...classes.owner];
  const edit = (group: string, name: string, operations: string[]) =>
    operations.length > 0
      ? [execute({ group }, name, "global", operations)]
      : [];
  return {
    version: AUTH_LANGUAGE_VERSION,
    grants: [
      read({ group: rosters.guests }, "guests"),
      read({ group: rosters.members }, "members"),
      read({ group: rosters.admins }, "admins"),
      read({ group: rosters.owners }, "owners"),
      read({ group: rosters.bots }, "bots"),
      ...edit(rosters.guests, "guests-comment", [...classes.guest]),
      ...edit(rosters.members, "members-edit", member),
      ...edit(rosters.admins, "admins-edit", admin),
      ...edit(rosters.owners, "owners-edit", owner),
      execute({ group: rosters.bots }, "bots-everything"),
      execute({ address: foundingBotAddress }, "auth-administrator", "auth"),
    ],
  };
}
