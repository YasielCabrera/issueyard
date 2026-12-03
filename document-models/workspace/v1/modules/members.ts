import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { normalizeAddress, sameAddress } from "../../../shared/rules.js";
import { MemberProfileInput, workspaceModel } from "../definition.js";

/** 03 "Workspace": `^[a-z0-9][a-z0-9-]{0,38}$`, unique per workspace. */
const isHandle = (handle: string) => /^[a-z0-9][a-z0-9-]{0,38}$/.test(handle);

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
      reduce(state, input, { errors }) {
        const { profile } = input;
        if (!isHandle(profile.handle)) throw new errors.HandleInvalid();
        const taken = state.members.some(
          (m) =>
            m.handle === profile.handle &&
            !sameAddress(m.address, profile.address),
        );
        if (taken) throw new errors.DuplicateHandle();
        const member = {
          id: profile.id,
          address: normalizeAddress(profile.address),
          handle: profile.handle,
          displayName: profile.displayName ?? null,
          avatarUrl: profile.avatarUrl ?? null,
          githubLogin: profile.githubLogin ?? null,
          githubUserId: profile.githubUserId ?? null,
          autoWatch: profile.autoWatch ?? null,
          joinedAt: profile.joinedAt,
        };
        const index = state.members.findIndex((m) =>
          sameAddress(m.address, profile.address),
        );
        if (index === -1) state.members.push(member);
        else state.members[index] = member;
      },
    }),

    removeMemberProfile: global({
      input: ph.input({
        fields: {
          address: ph.EthereumAddress({ required: true }),
          at: at(),
        },
      }),
      errors: { MemberNotFound: { code: "MEMBER_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        const index = state.members.findIndex((m) =>
          sameAddress(m.address, input.address),
        );
        if (index === -1) throw new errors.MemberNotFound();
        state.members.splice(index, 1);
      },
    }),
  }),
});
