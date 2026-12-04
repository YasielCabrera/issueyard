/**
 * The three mutations of 08 "Who adds and removes connections" and 18
 * "Administrative mutations". The index subgraph checks the caller's
 * membership and dispatches through its write client, which signs as the
 * bot; these functions decide what to dispatch. Host, kind, login and
 * `secretRef` come from the grant, and a login from GitHub, never from an
 * argument.
 */
import type { Action } from "document-model";
import { Workspace } from "../../document-models/workspace/index.js";
import { isDesktop, isEnvTokenName } from "./config.js";
import { GitHubError } from "./errors.js";
import { assertPublicHost } from "./hosts.js";
import type { GithubSyncService, Role } from "./service.js";

export type Dispatch = (
  workspaceId: string,
  actions: Action[],
) => Promise<void>;

export type ConnectionInfo = {
  id: string;
  host: string;
  kind: string;
  accountLogin: string;
  ownerAddress: string;
  createdAt: string;
};

/**
 * `secretRef` is never a free string (14 §7): `env:` names come from the
 * allowlist and `gh-cli:` refs exist only on a desktop.
 */
export async function assertSecretRefAllowed(
  secretRef: string,
  host: string,
  resolveHost?: (host: string) => Promise<string[]>,
): Promise<void> {
  await assertPublicHost(host, resolveHost);
  if (secretRef.startsWith("env:")) {
    if (!isEnvTokenName(secretRef.slice(4)))
      throw new GitHubError(
        "ENV_NOT_ALLOWED",
        "That environment variable can't be used as a GitHub token.",
      );
    if (!isDesktop())
      throw new GitHubError(
        "ENV_NOT_ALLOWED",
        "Environment tokens are used only on a desktop.",
      );
  }
  if (secretRef.startsWith("gh-cli:") && !isDesktop())
    throw new GitHubError(
      "INVALID_INPUT",
      "GitHub CLI is used only on a desktop.",
    );
}

export async function addGitHubConnection(
  service: GithubSyncService,
  dispatch: Dispatch,
  input: {
    caller: string;
    role: Role;
    workspaceId: string;
    id: string;
    grantId: string;
  },
): Promise<ConnectionInfo> {
  const store = service.sources.store;
  const grant = await store.peekGrant(input.grantId, input.caller);
  if (
    grant.kind === "APP_INSTALLATION" &&
    input.role !== "ADMIN" &&
    input.role !== "OWNER"
  )
    throw new GitHubError(
      "GRANT_NOT_FOUND",
      "The GitHub sign-in didn't finish. Try again.",
    );
  await assertSecretRefAllowed(
    grant.secret_ref,
    grant.host,
    service.ports.sources.http.resolveHost,
  );
  const workspace = await service.workspace(input.workspaceId);
  if (
    workspace?.githubConnections.some(
      (item) => item.secretRef === grant.secret_ref || item.id === input.id,
    )
  )
    throw new GitHubError(
      "DUPLICATE_CONNECTION",
      "This workspace already has a connection for that account.",
    );
  const spent = await store.spendGrant(input.grantId, input.caller);
  const createdAt = service.clock.now().toISOString();
  const connection = {
    id: input.id,
    host: spent.host,
    kind: spent.kind,
    accountLogin: spent.account_login,
    ownerAddress: input.caller.toLowerCase(),
    secretRef: spent.secret_ref,
    createdAt,
  };
  await dispatch(input.workspaceId, [
    Workspace.actions.addGithubConnection({
      connection: connection as never,
      at: createdAt,
    }),
  ]);
  const { secretRef: _, ...info } = connection;
  return info;
}

/**
 * Removes the connection in this workspace only. The store deletes the
 * secret when no connection on this Switchboard references it any more.
 */
export async function removeGitHubConnection(
  service: GithubSyncService,
  dispatch: Dispatch,
  input: { caller: string; role: Role; workspaceId: string; id: string },
): Promise<boolean> {
  const connection = await service.connection(input.workspaceId, input.id);
  if (!connection)
    throw new GitHubError(
      "CONNECTION_NOT_FOUND",
      "No connection with this id.",
    );
  const owns =
    connection.ownerAddress.toLowerCase() === input.caller.toLowerCase();
  if (!owns && input.role !== "ADMIN" && input.role !== "OWNER")
    throw new GitHubError(
      "FORBIDDEN",
      "Only its owner or an admin removes a connection.",
    );
  await dispatch(input.workspaceId, [
    Workspace.actions.removeGithubConnection({
      id: input.id,
      at: service.clock.now().toISOString(),
    }),
  ]);
  const still = (await service.workspacesUsing(connection.secretRef)).filter(
    (workspace) => workspace.id !== input.workspaceId,
  );
  if (!still.length) {
    await service.sources.store.deleteSecret(connection.secretRef);
    service.sources.forget(connection.secretRef);
  }
  return true;
}

/**
 * `SET_MEMBER_GITHUB` with the login and user id GitHub reports for one of
 * the caller's connections, or nulls to clear. An admin may only clear
 * another member's mapping.
 */
export async function setMemberGitHub(
  service: GithubSyncService,
  dispatch: Dispatch,
  input: {
    caller: string;
    role: Role;
    workspaceId: string;
    address?: string | null;
    connectionId?: string | null;
  },
): Promise<boolean> {
  const caller = input.caller.toLowerCase();
  const address = (input.address ?? caller).toLowerCase();
  const at = service.clock.now().toISOString();
  const workspace = await service.workspace(input.workspaceId);
  if (
    !workspace?.members.some(
      (member) => member.address.toLowerCase() === address,
    )
  )
    throw new GitHubError("MEMBER_NOT_FOUND", "No member with this address.");
  if (!input.connectionId) {
    if (address !== caller && input.role !== "ADMIN" && input.role !== "OWNER")
      throw new GitHubError(
        "FORBIDDEN",
        "Only an admin clears another member's GitHub login.",
      );
    await dispatch(input.workspaceId, [
      Workspace.actions.setMemberGithub({
        address,
        githubLogin: null,
        githubUserId: null,
        at,
      }),
    ]);
    return true;
  }
  if (address !== caller)
    throw new GitHubError(
      "FORBIDDEN",
      "A member sets only their own GitHub login.",
    );
  const connection = await service.connection(
    input.workspaceId,
    input.connectionId,
  );
  if (!connection || connection.ownerAddress.toLowerCase() !== caller)
    throw new GitHubError(
      "CONNECTION_NOT_FOUND",
      "No connection with this id.",
    );
  const client = await service.sources.client(connection.secretRef);
  const user = await client.get<{ login?: string; id?: number }>(
    "/user",
    undefined,
    {
      budget: "interactive",
    },
  );
  if (user.status !== 200 || !user.body?.login || user.body.id == null)
    throw new GitHubError(
      "RECONNECT_NEEDED",
      "GitHub didn't identify the account.",
    );
  await dispatch(input.workspaceId, [
    Workspace.actions.setMemberGithub({
      address: caller,
      githubLogin: user.body.login,
      githubUserId: user.body.id,
      at,
    }),
  ]);
  return true;
}
