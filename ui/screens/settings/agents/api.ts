/**
 * What Account → Your agents and Workspace → Agents ask the Switchboard and
 * Renown (10 "Pairing"): the member's agents and pairing routes, the agents
 * query, the approve, grant and revoke mutations, and the Renown approval
 * that delegates the agent's key to the member.
 */
import { clientVersionHeaders } from "../../../lib/client-gate.js";
import {
  approveHostKey,
  RENOWN_POLL_MS,
  showRenownPage,
  type RenownWatch,
} from "../../../lib/host-key.js";
import { IndexApiError, refuseWhenOutdated } from "../../../lib/index-api.js";
import { t } from "../../../strings/index.js";

export type PairingStatus =
  | "waiting"
  | "requested"
  | "approved"
  | "rejected"
  | "expired";

export type PairingState = {
  status: PairingStatus;
  fingerprint?: string;
  did?: string;
  client?: string;
};

export type AgentUse = { id: string; lastUsedAt: string | null };

export type AgentAccess = "read-only" | "issues";

/** What an agent may do in one workspace. */
export type AgentGrant = {
  workspaceId: string;
  access: AgentAccess;
  mayPostToGitHub: boolean;
  defaultProjectId: string | null;
  /** The projects the agent may work in; null for every project. */
  projectIds: string[] | null;
};

export type GrantState = AgentGrant & {
  revokedAt: string | null;
  lastUsedAt: string | null;
};

export type MyAgent = {
  id: string;
  label: string;
  appKey: string;
  client: string | null;
  expiresAt: string | null;
  grants: GrantState[];
};

/** A workspace the Switchboard owns where the member may grant an agent. */
export type GrantableWorkspace = {
  id: string;
  name: string;
  slug: string;
  role: "owner" | "admin" | "member";
  projects: { id: string; key: string; name: string }[];
};

export type MyAgents = {
  workspaces: GrantableWorkspace[];
  agents: MyAgent[];
};

/** A pairing one of the owner's Tailscale devices started, which this app prompts for. */
export type IncomingPairing = {
  pairingId: string;
  code: string;
  label: string;
  fingerprint: string;
  client: string | null;
  device: { name: string; os: string; dnsName: string };
  expiresAt: string;
};

/** Whether other machines of the tailnet reach this Switchboard through Tailscale Serve. */
export type TailnetStatus = {
  state: "unavailable" | "stopped" | "running";
  dnsName: string | null;
  /** The URL Serve shares the API at, or null. */
  serving: string | null;
  /** Paths Serve still has to share for a remote bridge to work. */
  missing: string[];
};

export interface AgentsApi {
  /** The member's agents and the workspaces they may grant them. */
  mine(): Promise<MyAgents>;
  /** `lastUsedAt` per agent; empty where the owner can't say. */
  usage(workspaceId: string): Promise<AgentUse[]>;
  /** A pairing for a new agent, or for renewing one of the member's. */
  open(
    pairing: { label: string } | { agentId: string },
  ): Promise<{ pairingId: string; code: string }>;
  /** Makes a pairing a terminal or an agent started the member's, by its code. */
  claim(input: { code: string; label: string }): Promise<{ pairingId: string }>;
  pairing(pairingId: string): Promise<PairingState>;
  reject(pairingId: string): Promise<void>;
  /** The member delegates `did` to their address in Renown, for `days` days. */
  delegate(did: string, days: KeyDays, watch?: RenownWatch): Promise<void>;
  /**
   * The owner of a desktop approves its Switchboard's own key again, which
   * Renown signs for 7 days (15 "Desktop bootstrap", step 8).
   */
  approveServer(watch?: RenownWatch): Promise<void>;
  /** `grants` for a new agent; none for a renewal. */
  approve(input: {
    pairingId: string;
    fingerprint: string;
    grants?: AgentGrant[];
  }): Promise<void>;
  /** Adds the agent to a workspace, or changes what it may do there. */
  grant(agentId: string, grant: AgentGrant): Promise<void>;
  revoke(workspaceId: string, agentId: string): Promise<void>;
  /** Pairings the owner's Tailscale devices started, or null where this server prompts for none. */
  incoming(): Promise<IncomingPairing[] | null>;
  /** NOT_FOUND off the desktop. */
  tailnet(): Promise<TailnetStatus>;
}

const grantInput = (grant: AgentGrant) => ({
  ...grant,
  access: grant.access === "read-only" ? "READ_ONLY" : "ISSUES",
});

const RENOWN_WAIT_MS = 10 * 60 * 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How long an agent's key stays valid: its Renown delegation's lifetime.
 * Renown's console page reads `expiresInDays` and signs from 1 to 365 days;
 * it always sets an expiry, so no key lasts forever (docs/spikes/q08).
 */
export type KeyDays = number;
export const KEY_DAYS_PRESETS: readonly KeyDays[] = [1, 7, 30, 90, 365];
export const DEFAULT_KEY_DAYS: KeyDays = 30;
export const MAX_KEY_DAYS: KeyDays = 365;

export function httpAgentsApi(options: {
  origin: string;
  renownUrl: string | undefined;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  openWindow?: (url: string) => void;
}): AgentsApi {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const openWindow =
    options.openWindow ??
    ((url: string) => void window.open(url, "_blank", "noopener"));
  const routes = `${options.origin}/api/issueyard`;
  const headers = async () => {
    const token = await options.token();
    return {
      "content-type": "application/json",
      ...clientVersionHeaders,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  };
  async function route<T>(
    path: string,
    body?: unknown,
    notFound = "UNKNOWN",
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchFn(`${routes}/${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: await headers(),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new IndexApiError("NETWORK", String(error));
    }
    const json = (await response.json().catch(() => ({}))) as T & {
      code?: string;
      error?: string;
    };
    if (!response.ok)
      throw new IndexApiError(
        json.code ??
          (response.status === 429
            ? "RATE_LIMITED"
            : response.status === 404
              ? notFound
              : "UNKNOWN"),
        json.error ?? String(response.status),
      );
    return json;
  }
  async function graphql<T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    refuseWhenOutdated(query);
    let response: Response;
    try {
      response = await fetchFn(`${options.origin}/graphql/issueyard`, {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ query, variables }),
      });
    } catch (error) {
      throw new IndexApiError("NETWORK", String(error));
    }
    const body = (await response.json().catch(() => ({}))) as {
      data?: T;
      errors?: { message: string; extensions?: { code?: string } }[];
    };
    const first = body.errors?.[0];
    if (first)
      throw new IndexApiError(
        first.extensions?.code ?? "UNKNOWN",
        first.message,
      );
    if (!body.data) throw new IndexApiError("UNKNOWN", String(response.status));
    return body.data;
  }
  return {
    mine: () => route("agents/mine"),
    async usage(workspaceId) {
      const data = await graphql<{ agents: AgentUse[] }>(
        "query ($workspaceId: PHID!) { agents(workspaceId: $workspaceId) { id lastUsedAt } }",
        { workspaceId },
      );
      return data.agents;
    },
    open: (pairing) => route("agents/pairings", pairing),
    // A wrong code answers 404 without naming a pairing.
    claim: (input) =>
      route("agents/pairings/claim", input, "PAIRING_NOT_FOUND"),
    pairing: (pairingId) =>
      route(`agents/pairings/${encodeURIComponent(pairingId)}`),
    async reject(pairingId) {
      await route(
        `agents/pairings/${encodeURIComponent(pairingId)}/reject`,
        {},
      );
    },
    approveServer: (watch) =>
      approveHostKey(
        { origin: options.origin, token: options.token, openWindow, fetchFn },
        watch,
      ),
    async delegate(did, days, watch) {
      // Renown's console flow delegates any did:key; Connect's own redirect
      // flow only its own (docs/spikes/q08). Nothing on Connect's side reads the
      // result, so this waits for the session and approveAgent checks Renown.
      const renown = options.renownUrl;
      if (!renown)
        throw new IndexApiError("NETWORK", "No Renown is configured.");
      const session = crypto.randomUUID();
      const page = new URL("/console", renown);
      page.searchParams.set("session", session);
      page.searchParams.set("connect", did);
      page.searchParams.set("app", did);
      page.searchParams.set("expiresInDays", String(days));
      showRenownPage("agent", page.toString(), openWindow, watch);
      const deadline = Date.now() + RENOWN_WAIT_MS;
      while (Date.now() < deadline) {
        watch?.signal?.throwIfAborted();
        const answer = await fetchFn(
          new URL(`/api/console/session/${session}`, renown),
        )
          .then((response) => response.json() as Promise<{ status?: string }>)
          .catch(() => ({ status: "pending" }));
        if (answer.status === "ready") return;
        await sleep(RENOWN_POLL_MS);
      }
      throw new Error(t("settings.agents.renownTimedOut"));
    },
    async approve({ grants, ...input }) {
      await graphql(
        "mutation ($input: ApproveAgentInput!) { approveAgent(input: $input) { id } }",
        {
          input: grants ? { ...input, grants: grants.map(grantInput) } : input,
        },
      );
    },
    async grant(agentId, grant) {
      await graphql(
        "mutation ($agentId: OID!, $grant: AgentGrantInput!) { grantAgent(agentId: $agentId, grant: $grant) { id } }",
        { agentId, grant: grantInput(grant) },
      );
    },
    async incoming() {
      try {
        return await route<IncomingPairing[]>(
          "agents/incoming-pairings",
          undefined,
          "NOT_FOUND",
        );
      } catch (error) {
        if (error instanceof IndexApiError && error.code === "NOT_FOUND")
          return null;
        throw error;
      }
    },
    tailnet: () => route("bridge/tailnet", undefined, "NOT_FOUND"),
    async revoke(workspaceId, agentId) {
      await graphql(
        "mutation ($workspaceId: PHID!, $agentId: OID!) { revokeAgent(workspaceId: $workspaceId, agentId: $agentId) }",
        { workspaceId, agentId },
      );
    },
  };
}
