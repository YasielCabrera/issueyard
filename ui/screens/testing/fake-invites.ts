// Owner: lane L2. Invitations for component tests (18 `createInvite` to `acceptInvite`).
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeInvites {
  constructor(readonly api: FakeIndexApi) {}

  createInvite: FakeMethod<"createInvite"> = () => {
    throw new Error("not built: createInvite");
  };
  revokeInvite: FakeMethod<"revokeInvite"> = () => {
    throw new Error("not built: revokeInvite");
  };
  acceptInvite: FakeMethod<"acceptInvite"> = () => {
    throw new Error("not built: acceptInvite");
  };
  invites: FakeMethod<"invites"> = () => {
    throw new Error("not built: invites");
  };
  invite: FakeMethod<"invite"> = () => {
    throw new Error("not built: invite");
  };
}
