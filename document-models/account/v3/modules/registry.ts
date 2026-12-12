import { ph } from "document-model";
import { EPOCH, at } from "../../../shared/types.js";
import { normalizeAddress } from "../../../shared/rules.js";
import { accountModel } from "../definition.js";

const MembershipNotFound = { code: "MEMBERSHIP_NOT_FOUND" };

type Memberships = { workspaceId: string; leftAt?: string | null }[];

/** The membership the account holds now in `workspaceId`, if any. */
const activeMembership = <M extends Memberships[number]>(
  memberships: M[],
  workspaceId: string,
) => memberships.find((m) => m.workspaceId === workspaceId && m.leftAt == null);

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
      reduce(state, input, { errors }) {
        if (state.createdAt !== EPOCH) throw new errors.AlreadyInitialized();
        state.address = normalizeAddress(input.address);
        state.homeUrl = input.homeUrl;
        state.createdAt = input.at;
      },
    }),

    setHome: global({
      input: ph.input({
        fields: { homeUrl: ph.URL({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.homeUrl = input.homeUrl;
      },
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
      reduce(state, input, { errors }) {
        if (activeMembership(state.memberships, input.workspaceId)) {
          throw new errors.DuplicateMembership();
        }
        const membership = {
          id: input.id,
          workspaceId: input.workspaceId,
          driveId: input.driveId,
          ownerUrl: input.ownerUrl,
          slug: input.slug,
          name: input.name,
          joinedAt: input.at,
          leftAt: null,
        };
        const left = state.memberships.findIndex(
          (m) => m.workspaceId === input.workspaceId,
        );
        if (left === -1) state.memberships.push(membership);
        else state.memberships[left] = membership;
      },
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
      reduce(state, input, { errors }) {
        const membership = activeMembership(
          state.memberships,
          input.workspaceId,
        );
        if (!membership) throw new errors.MembershipNotFound();
        if (input.slug != null) membership.slug = input.slug;
        if (input.name != null) membership.name = input.name;
        if (input.ownerUrl != null) membership.ownerUrl = input.ownerUrl;
      },
    }),

    removeMembership: global({
      input: ph.input({
        fields: { workspaceId: ph.PHID({ required: true }), at: at() },
      }),
      errors: { MembershipNotFound },
      reduce(state, input, { errors }) {
        const membership = activeMembership(
          state.memberships,
          input.workspaceId,
        );
        if (!membership) throw new errors.MembershipNotFound();
        membership.leftAt = input.at;
      },
    }),
  }),
});
