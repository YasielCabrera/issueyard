// The GitHub routes of 08 "Routes and mutations" and the three GitHub
// mutations of the index subgraph, as Connect calls them: with the
// signed-in user's bearer token, on the Switchboard that owns the
// workspace. A token travels only in the body of `POST tokens`, inward.
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { clientVersionHeaders, updateRequiredFor } from "./client-gate.js";
import { switchboardOrigin } from "./use-index-api.js";

export type LocalAccount = {
  source: "gh-cli" | "env";
  host: string;
  login?: string;
  name?: string;
};

export type StoredSecret = {
  secretId: string;
  host: string;
  kind: string;
  accountLogin: string;
  workspaces: { id: string; name: string }[];
};

export type DeviceStart = {
  attemptId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: string;
  interval: number;
};

export type DevicePoll = {
  status: "pending" | "denied" | "expired" | "done";
  grantId?: string;
  accountLogin?: string;
};

export type Grant = { grantId: string; accountLogin: string };

export type GrantSource =
  | { source: "gh-cli"; host: string; login: string }
  | { source: "env"; name: string }
  | { secretId: string };

export type RepositoryStatus = {
  repositoryId: string;
  projectId: string;
  lastRunAt: string | null;
  lastSyncedAt: string | null;
  nextRunAt: string | null;
  error: string | null;
  pausedUntil: string | null;
  importing: { imported: number; total: number | null } | null;
  openGitHubIssueCount: number | null;
  /** `PENDING` while the mode-switch question is open (08 "Sync modes"). */
  modeSwitch?: "LOCAL" | "REMOTE" | "PENDING" | null;
  /** The last webhook delivery about the repository, on a hosted Switchboard. */
  lastDeliveryAt?: string | null;
};

export type SyncStatus = {
  repositories: RepositoryStatus[];
  connections: {
    id: string;
    state: "CONNECTED" | "RECONNECT_NEEDED" | "RATE_LIMITED";
    pausedUntil: string | null;
  }[];
  deviceFlow: boolean;
};

export type PickerRepository = {
  githubRepoId: number;
  owner: string;
  name: string;
  private: boolean;
  githubIssuesEnabled: boolean;
  boundToProject: { projectId: string; key: string | null } | null;
};

export type Preview = {
  labels: {
    matching: number;
    toCreate: number;
    /** The labels **Create all now** creates in the project. */
    missing?: { name: string; color: string }[];
  };
  openGitHubIssues: number | null;
  resumable: number;
};

/** A ticket's push state (08 `GET tickets/<ticketId>`). */
export type TicketPushState = {
  push: {
    queued: boolean;
    error: string | null;
    rejected: { field: string; value: string; message: string }[];
    heldFields: string[];
    /** Why the fields are held (08 "Agents and GitHub"). */
    heldReason: "AGENT" | "AGENT_AUTOMATION" | null;
  } | null;
  comments: { commentId: string; error: string | null; unposted: boolean }[];
  publish: { queued: boolean; error: string | null } | null;
};

/** One untracked GitHub issue in the **Link GitHub issue** picker. */
export type GitHubIssueChoice = {
  repositoryId: string;
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
};

export type GitHubIssueSnapshot = {
  title: string;
  description: string;
  labels: string[];
  assignees: string[];
  state: "OPEN" | "CLOSED";
};

export type ConnectionInfo = {
  id: string;
  host: string;
  kind: string;
  accountLogin: string;
  ownerAddress: string;
};

export interface GitHubApi {
  status(workspaceId: string): Promise<SyncStatus>;
  localAccounts(workspaceId: string): Promise<LocalAccount[]>;
  secrets(workspaceId: string): Promise<StoredSecret[]>;
  deviceStart(workspaceId: string): Promise<DeviceStart>;
  devicePoll(workspaceId: string, attemptId: string): Promise<DevicePoll>;
  pasteToken(workspaceId: string, token: string): Promise<Grant>;
  grant(workspaceId: string, source: GrantSource): Promise<Grant>;
  installations(
    workspaceId: string,
    connectionId: string,
    refresh?: boolean,
  ): Promise<{
    installations: { installationId: number; accountLogin: string }[];
    installLink: string | null;
  }>;
  repositories(
    workspaceId: string,
    connectionId: string,
    options?: { query?: string; cursor?: string | null },
  ): Promise<{ repositories: PickerRepository[]; nextCursor: string | null }>;
  preview(
    connectionId: string,
    githubRepoId: number,
    projectId: string,
  ): Promise<Preview>;
  resumeTracking(repositoryId: string): Promise<{ resumed: number }>;
  syncNow(repositoryId: string): Promise<{ queued: boolean }>;
  differences(repositoryId: string): Promise<{ differing: number }>;
  modeSwitch(
    repositoryId: string,
    keep: "LOCAL" | "REMOTE",
  ): Promise<{ recorded: boolean }>;
  addConnection(input: {
    workspaceId: string;
    id: string;
    grantId: string;
  }): Promise<ConnectionInfo>;
  removeConnection(workspaceId: string, id: string): Promise<boolean>;
  setMemberGitHub(
    workspaceId: string,
    connectionId: string | null,
    address?: string,
  ): Promise<boolean>;
  ticketState(ticketId: string): Promise<TicketPushState>;
  retry(ticketId: string, commentId?: string): Promise<{ queued: boolean }>;
  refreshTicket(ticketId: string): Promise<{ queued: boolean }>;
  issues(projectId: string, query: string): Promise<GitHubIssueChoice[]>;
  issue(
    workspaceId: string,
    repositoryId: string,
    number: number,
  ): Promise<GitHubIssueSnapshot>;
  /** Every `LINK_GITHUB_ISSUE` field but `keep`, `revisionId` and `at`. */
  prepareGitHubIssue(
    workspaceId: string,
    repositoryId: string,
    number: number,
  ): Promise<Record<string, unknown>>;
}

/** What `GET files/<opaque id>` answers: where the attachment's ticket is. */
export type FileTarget = {
  workspaceSlug: string | null;
  ticketKey: string | null;
  ticketId: string;
  attachmentId: string | null;
};

export type AppInstallation = {
  installationId: number;
  accountLogin: string;
  repositoryCount: number | null;
};

export type WebhookEndpoint = {
  key: string;
  url: string;
  lastDeliveryAt: string | null;
};

/**
 * The routes of a hosted Switchboard (08 "Hosted Switchboards"): the
 * team's app, its webhook endpoints and the attachment links GitHub shows.
 */
export interface HostedGitHubApi {
  file(opaqueId: string): Promise<FileTarget>;
  appInstallations(workspaceId: string): Promise<AppInstallation[]>;
  grantInstallation(
    workspaceId: string,
    installationId: number,
  ): Promise<Grant>;
  webhooks(workspaceId: string): Promise<WebhookEndpoint[]>;
  rotateWebhook(workspaceId: string, key: string): Promise<WebhookEndpoint>;
}

/** A failed call: `code` is the `{code}` of the answer, or `NETWORK`. */
export class GitHubApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GitHubApiError";
  }
}

const MUTATIONS = {
  addConnection: `mutation AddGitHubConnection($input: AddGitHubConnectionInput!) { addGitHubConnection(input: $input) { id host kind accountLogin ownerAddress } }`,
  removeConnection: `mutation RemoveGitHubConnection($workspaceId: PHID!, $id: OID!) { removeGitHubConnection(workspaceId: $workspaceId, id: $id) }`,
  setMemberGitHub: `mutation SetMemberGitHub($workspaceId: PHID!, $address: EthereumAddress, $connectionId: OID) { setMemberGitHub(workspaceId: $workspaceId, address: $address, connectionId: $connectionId) }`,
};

/** A write is refused locally while this build is below the server's minimum. */
function refuseWhenOutdated(): void {
  if (updateRequiredFor() !== undefined)
    throw new GitHubApiError(
      "CLIENT_TOO_OLD",
      "Update the app to make changes.",
    );
}

type HttpOptions = {
  origin: string;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
};

/** The authenticated `fetch` of the GitHub routes, shared by both clients. */
function transport(options: HttpOptions) {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const headers = async () => {
    const token = await options.token();
    return {
      "content-type": "application/json",
      ...clientVersionHeaders,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  };
  async function call<T>(
    method: "GET" | "POST",
    path: string,
    query: Record<string, string | undefined> = {},
    body?: unknown,
  ): Promise<T> {
    const search = new URLSearchParams(
      Object.entries(query).filter(
        (entry): entry is [string, string] => !!entry[1],
      ),
    ).toString();
    if (method === "POST") refuseWhenOutdated();
    let response: Response;
    try {
      response = await fetchFn(
        `${options.origin}/api/ticket-landia/github/${path}${search ? `?${search}` : ""}`,
        {
          method,
          headers: await headers(),
          body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
        },
      );
    } catch (error) {
      throw new GitHubApiError("NETWORK", String(error));
    }
    const answer = (await response.json().catch(() => null)) as
      | (T & { code?: string; message?: string })
      | null;
    if (!response.ok)
      throw new GitHubApiError(
        answer?.code ?? "UNKNOWN",
        answer?.message ?? `HTTP ${response.status}`,
      );
    return answer as T;
  }
  return { call, headers, fetchFn };
}

export function httpHostedGitHubApi(options: HttpOptions): HostedGitHubApi {
  const { call } = transport(options);
  return {
    file: (opaqueId) => call("GET", `files/${encodeURIComponent(opaqueId)}`),
    appInstallations: (workspaceId) =>
      call("GET", "app/installations", { workspaceId }),
    grantInstallation: (workspaceId, installationId) =>
      call("POST", "grants", {}, { workspaceId, installationId }),
    webhooks: (workspaceId) => call("GET", "webhooks", { workspaceId }),
    rotateWebhook: (workspaceId, key) =>
      call("POST", "webhooks/rotate", {}, { workspaceId, key }),
  };
}

export function httpGitHubApi(options: HttpOptions): GitHubApi {
  const { call, headers, fetchFn } = transport(options);
  async function mutate<T>(
    name: keyof typeof MUTATIONS,
    field: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    refuseWhenOutdated();
    let response: Response;
    try {
      response = await fetchFn(`${options.origin}/graphql/ticket-landia`, {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ query: MUTATIONS[name], variables }),
      });
    } catch (error) {
      throw new GitHubApiError("NETWORK", String(error));
    }
    const body = (await response.json().catch(() => ({}))) as {
      data?: Record<string, unknown> | null;
      errors?: { message: string; extensions?: { code?: string } }[];
    };
    const first = body.errors?.[0];
    if (first)
      throw new GitHubApiError(
        first.extensions?.code ?? "UNKNOWN",
        first.message,
      );
    return body.data?.[field] as T;
  }
  return {
    status: (workspaceId) => call("GET", "status", { workspaceId }),
    localAccounts: (workspaceId) =>
      call("GET", "local-accounts", { workspaceId }),
    secrets: (workspaceId) => call("GET", "secrets", { workspaceId }),
    deviceStart: (workspaceId) =>
      call("POST", "device/start", {}, { workspaceId }),
    devicePoll: (workspaceId, attemptId) =>
      call("GET", `device/${encodeURIComponent(attemptId)}`, { workspaceId }),
    pasteToken: (workspaceId, token) =>
      call("POST", "tokens", {}, { workspaceId, host: "github.com", token }),
    grant: (workspaceId, source) =>
      call("POST", "grants", {}, { workspaceId, ...source }),
    installations: (workspaceId, connectionId, refresh) =>
      call(
        "GET",
        `connections/${encodeURIComponent(connectionId)}/installations`,
        {
          workspaceId,
          refresh: refresh ? "true" : undefined,
        },
      ),
    repositories: (workspaceId, connectionId, options = {}) =>
      call(
        "GET",
        `connections/${encodeURIComponent(connectionId)}/repositories`,
        {
          workspaceId,
          query: options.query,
          cursor: options.cursor ?? undefined,
        },
      ),
    preview: (connectionId, githubRepoId, projectId) =>
      call(
        "GET",
        `connections/${encodeURIComponent(connectionId)}/repositories/${githubRepoId}/preview`,
        { projectId },
      ),
    resumeTracking: (repositoryId) =>
      call(
        "POST",
        `repositories/${encodeURIComponent(repositoryId)}/resume-tracking`,
      ),
    syncNow: (repositoryId) =>
      call("POST", `repositories/${encodeURIComponent(repositoryId)}/sync`),
    differences: (repositoryId) =>
      call(
        "GET",
        `repositories/${encodeURIComponent(repositoryId)}/differences`,
      ),
    modeSwitch: (repositoryId, keep) =>
      call(
        "POST",
        `repositories/${encodeURIComponent(repositoryId)}/mode-switch`,
        {},
        { keep },
      ),
    addConnection: (input) =>
      mutate("addConnection", "addGitHubConnection", { input }),
    removeConnection: (workspaceId, id) =>
      mutate("removeConnection", "removeGitHubConnection", { workspaceId, id }),
    setMemberGitHub: (workspaceId, connectionId, address) =>
      mutate("setMemberGitHub", "setMemberGitHub", {
        workspaceId,
        connectionId,
        address: address ?? null,
      }),
    ticketState: (ticketId) =>
      call("GET", `tickets/${encodeURIComponent(ticketId)}`),
    retry: (ticketId, commentId) =>
      call(
        "POST",
        `tickets/${encodeURIComponent(ticketId)}/retry`,
        {},
        commentId ? { commentId } : {},
      ),
    refreshTicket: (ticketId) =>
      call("POST", `tickets/${encodeURIComponent(ticketId)}/refresh`),
    issues: (projectId, query) => call("GET", "issues", { projectId, query }),
    issue: (workspaceId, repositoryId, number) =>
      call("GET", "issue", {
        workspaceId,
        repositoryId,
        number: String(number),
      }),
    prepareGitHubIssue: (workspaceId, repositoryId, number) =>
      call("POST", "issue/prepare", {}, { workspaceId, repositoryId, number }),
  };
}

const GitHubApiContext = createContext<GitHubApi | null>(null);

/** Puts `api` in place of the Switchboard's GitHub routes, for tests. */
export function GitHubApiProvider(props: {
  api: GitHubApi;
  children: ReactNode;
}) {
  return (
    <GitHubApiContext.Provider value={props.api}>
      {props.children}
    </GitHubApiContext.Provider>
  );
}

/** The GitHub client, or undefined while Connect has no Switchboard. */
export function useGitHubApi(): GitHubApi | undefined {
  const provided = useContext(GitHubApiContext);
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      provided ??
      (origin
        ? httpGitHubApi({ origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, origin],
  );
}

const HostedContext = createContext<HostedGitHubApi | null>(null);

/** Puts `api` in place of the hosted Switchboard's routes, for tests. */
export function HostedGitHubApiProvider(props: {
  api: HostedGitHubApi;
  children: ReactNode;
}) {
  return (
    <HostedContext.Provider value={props.api}>
      {props.children}
    </HostedContext.Provider>
  );
}

/** The hosted routes' client, or undefined while Connect has no Switchboard. */
export function useHostedGitHubApi(): HostedGitHubApi | undefined {
  const provided = useContext(HostedContext);
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      provided ??
      (origin
        ? httpHostedGitHubApi({ origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, origin],
  );
}
