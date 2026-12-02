import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { MemberProfileInput, workspaceModel } from "../definition.js";

export const workspaceMembers = workspaceModel.module("members", {
  operations: ({ global }) => ({
    upsertMemberProfile: global({
      input: ph.input({
        fields: {
          profile: ph.ref(MemberProfileInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        HandleInvalid: { code: "HANDLE_INVALID" },
        DuplicateHandle: { code: "DUPLICATE_HANDLE" },
      },
      reduce: notImplemented,
    }),

    removeMemberProfile: global({
      input: ph.input({
        fields: {
          address: ph.EthereumAddress({ required: true }),
          at: at(),
        },
      }),
      errors: { MemberNotFound: { code: "MEMBER_NOT_FOUND" } },
      reduce: notImplemented,
    }),
  }),
});
