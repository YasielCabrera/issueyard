import { ph } from "document-model";
import { GitHubAuthKind, at } from "../../../shared/types.js";
import { normalizeAddress, sameAddress } from "../../../shared/rules.js";
import { workspaceModel } from "../definition.js";

const GitHubConnectionInput = ph.input("GitHubConnectionInput", {
  fields: {
    id: ph.OID({ required: true }),
    host: ph.String({ required: true }),
    kind: ph.ref(GitHubAuthKind, { required: true }),
    accountLogin: ph.String({ required: true }),
    ownerAddress: ph.EthereumAddress({ required: true }),
    secretRef: ph.String({ required: true }),
    createdAt: ph.DateTime({ required: true }),
  },
});

/**
 * GitHub connections and member login mapping (03, 08). Keys say `Github`
 * because the action type is derived by splitting on capitals, and `GitHub`
 * would become `GIT_HUB`.
 */
export const workspaceGithub = workspaceModel.module("github", {
  operations: ({ global }) => ({
    setMemberGithub: global({
      input: ph.input({
        fields: {
          address: ph.EthereumAddress({ required: true }),
          githubLogin: ph.String(),
          githubUserId: ph.Int(),
          at: at(),
        },
      }),
      errors: { MemberNotFound: { code: "MEMBER_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        const member = state.members.find((item) =>
          sameAddress(item.address, input.address),
        );
        if (!member) throw new errors.MemberNotFound();
        if (input.githubLogin !== undefined)
          member.githubLogin = input.githubLogin;
        if (input.githubUserId !== undefined)
          member.githubUserId = input.githubUserId;
      },
    }),

    addGithubConnection: global({
      input: ph.input({
        fields: {
          connection: ph.ref(GitHubConnectionInput, { required: true }),
          at: at(),
        },
      }),
      errors: { DuplicateConnection: { code: "DUPLICATE_CONNECTION" } },
      reduce(state, input, { errors }) {
        const { connection } = input;
        const duplicate = state.githubConnections.some(
          (item) =>
            item.id === connection.id ||
            item.secretRef === connection.secretRef,
        );
        if (duplicate) throw new errors.DuplicateConnection();
        state.githubConnections.push({
          id: connection.id,
          host: connection.host,
          kind: connection.kind,
          accountLogin: connection.accountLogin,
          ownerAddress: normalizeAddress(connection.ownerAddress),
          secretRef: connection.secretRef,
          createdAt: connection.createdAt,
        });
      },
    }),

    removeGithubConnection: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { ConnectionNotFound: { code: "CONNECTION_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        const index = state.githubConnections.findIndex(
          (item) => item.id === input.id,
        );
        if (index === -1) throw new errors.ConnectionNotFound();
        state.githubConnections.splice(index, 1);
      },
    }),
  }),
});
