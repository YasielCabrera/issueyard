import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { accountModel } from "../definition.js";

const MembershipNotFound = { code: "MEMBERSHIP_NOT_FOUND" };

export const accountRegistry = accountModel.module("registry", {
  operations: ({ global }) => ({
    initAccount: global({
      input: ph.input({
        fields: {
          address: ph.EthereumAddress({ required: true }),
          homeUrl: ph.URL({ required: true }),
          at: at(),
        },
      }),
      errors: { AlreadyInitialized: { code: "ALREADY_INITIALIZED" } },
      reduce: notImplemented,
    }),

    setHome: global({
      input: ph.input({
        fields: { homeUrl: ph.URL({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    addMembership: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          workspaceId: ph.PHID({ required: true }),
          driveId: ph.PHID({ required: true }),
          ownerUrl: ph.URL({ required: true }),
          slug: ph.String({ required: true }),
          name: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: { DuplicateMembership: { code: "DUPLICATE_MEMBERSHIP" } },
      reduce: notImplemented,
    }),

    updateMembership: global({
      input: ph.input({
        fields: {
          workspaceId: ph.PHID({ required: true }),
          slug: ph.String(),
          name: ph.String(),
          ownerUrl: ph.URL(),
          at: at(),
        },
      }),
      errors: { MembershipNotFound },
      reduce: notImplemented,
    }),

    removeMembership: global({
      input: ph.input({
        fields: { workspaceId: ph.PHID({ required: true }), at: at() },
      }),
      errors: { MembershipNotFound },
      reduce: notImplemented,
    }),
  }),
});
