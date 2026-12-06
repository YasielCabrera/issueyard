// Owner: lane L4. The account registry on a home for component tests (18 "Account registry (home)").
import type { AccountImport, AccountInfo } from "../../lib/index-api.js";
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeHome {
  constructor(readonly api: FakeIndexApi) {}

  /** `createAccount` with `import`; without one the fake's own `createAccount` answers. */
  importAccount = (_imported: AccountImport): AccountInfo => {
    throw new Error("not built: createAccount(import)");
  };
  changeHome: FakeMethod<"changeHome"> = () => {
    throw new Error("not built: changeHome");
  };
  addMembership: FakeMethod<"addMembership"> = () => {
    throw new Error("not built: addMembership");
  };
  removeMembership: FakeMethod<"removeMembership"> = () => {
    throw new Error("not built: removeMembership");
  };
}
