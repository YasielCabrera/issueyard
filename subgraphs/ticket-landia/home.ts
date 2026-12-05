/** Owner: lane L4. The account registry on the account's home (04 "Changing home"; 18 "Account registry (home)"). */
import type { AdminContext } from "./admin.js";
import type {
  AccountImportArgs,
  AccountInfoRow,
  MembershipInputArgs,
} from "./sharing-types.js";

/** `createAccount` with `import`: the same account, plus the imported preferences and memberships. */
export function createAccountWithImport(
  _ctx: AdminContext,
  _imported: AccountImportArgs,
): Promise<AccountInfoRow> {
  throw new Error("not built: createAccount(import)");
}

/** On the old home: `SET_HOME`, then `NOT_HOME` for this account's mutations. */
export function changeHome(
  _ctx: AdminContext,
  _args: { homeUrl: string },
): Promise<AccountInfoRow> {
  throw new Error("not built: changeHome");
}

export function addMembership(
  _ctx: AdminContext,
  _input: MembershipInputArgs,
): Promise<AccountInfoRow> {
  throw new Error("not built: addMembership");
}

export function removeMembership(
  _ctx: AdminContext,
  _args: { workspaceId: string },
): Promise<AccountInfoRow> {
  throw new Error("not built: removeMembership");
}
