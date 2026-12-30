// The account registry on a home for component tests (18 "Account registry (home)").
import {
  IndexApiError,
  type AccountImport,
  type AccountInfo,
} from "../../lib/index-api.js";
import type { AccountMembership } from "../../lib/account.js";
import { AT } from "./documents.js";
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

/** The account's membership `n`, on the server `ownerUrl`. */
export const accountMembership = (
  n: number,
  ownerUrl: string,
): AccountMembership => ({
  id: `m${n}`,
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  ownerUrl,
  slug: `team-${n}`,
  name: `Team ${n}`,
  joinedAt: AT,
});

/**
 * The rules of the home: one account, memberships that are refreshed when
 * added again, and `NOT_HOME` for every account call after `changeHome`.
 */
export class FakeHome {
  /** What this home calls itself, for an account it creates from an import. */
  homeUrl = "http://127.0.0.1:7879";
  /** The new home's URL once `changeHome` ran; the account's calls then answer `NOT_HOME`. */
  movedTo: string | undefined;

  constructor(readonly api: FakeIndexApi) {}

  /** `createAccount` with `import`; without one the fake's own `createAccount` answers. */
  importAccount = (imported: AccountImport): AccountInfo => {
    this.api.account_ ??= {
      address: this.api.address,
      displayName: null,
      homeUrl: this.homeUrl,
      driveId: "home-drive",
      documentId: "account-doc",
      memberships: (imported.memberships ?? []).map((m, n) => ({
        ...m,
        id: `m-${n}`,
        joinedAt: AT,
        leftAt: null,
      })),
      createdAt: AT,
    };
    return this.api.account_;
  };

  private home(): AccountInfo {
    const account = this.api.account_;
    if (!account)
      throw new IndexApiError(
        "ACCOUNT_NOT_FOUND",
        "This server holds no account for you.",
      );
    if (this.movedTo)
      throw new IndexApiError(
        "NOT_HOME",
        "Only your home server can do this.",
        {
          homeUrl: this.movedTo,
        },
      );
    return account;
  }

  changeHome: FakeMethod<"changeHome"> = ({ homeUrl }) => {
    const account = this.home();
    this.movedTo = homeUrl;
    account.homeUrl = homeUrl;
    return account;
  };

  addMembership: FakeMethod<"addMembership"> = (input) => {
    const account = this.home();
    const held = account.memberships.find(
      (m) => m.workspaceId === input.workspaceId && m.leftAt === null,
    );
    if (held) Object.assign(held, input);
    else
      account.memberships.push({
        ...input,
        id: `m-${account.memberships.length}`,
        joinedAt: AT,
        leftAt: null,
      });
    return account;
  };

  removeMembership: FakeMethod<"removeMembership"> = ({ workspaceId }) => {
    const account = this.home();
    const held = account.memberships.find(
      (m) => m.workspaceId === workspaceId && m.leftAt === null,
    );
    if (!held)
      throw new IndexApiError(
        "MEMBERSHIP_NOT_FOUND",
        "This workspace isn't in your list.",
      );
    held.leftAt = AT;
    return account;
  };
}
