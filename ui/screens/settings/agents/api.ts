/**
 * What Settings → Agents asks the workspace's owner Switchboard and Renown
 * (10 "Pairing"): the member's pairing routes, the agents query and the
 * approve and revoke mutations, and the Renown approval that delegates the
 * agent's key to the member.
 */
import { clientVersionHeaders } from "../../../lib/client-gate.js";
import { IndexApiError, refuseWhenOutdated } from "../../../lib/index-api.js";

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

export type NewPairing = {
  label: string;
  access: "read-only" | "tickets";
  mayPostToGitHub: boolean;
  defaultProjectId: string | null;
};

export interface AgentsApi {
  /** `lastUsedAt` per agent; empty where the owner can't say. */
  usage(workspaceId: string): Promise<AgentUse[]>;
  open(
    workspaceId: string,
    pairing: NewPairing | { agentId: string },
  ): Promise<{ pairingId: string; code: string }>;
  pairing(pairingId: string): Promise<PairingState>;
  reject(pairingId: string): Promise<void>;
  /** The member delegates `did` to their address in Renown. */
  delegate(did: string): Promise<void>;
  approve(input: {
    workspaceId: string;
    pairingId: string;
    fingerprint: string;
  }): Promise<void>;
  revoke(workspaceId: string, agentId: string): Promise<void>;
}

const RENOWN_WAIT_MS = 10 * 60 * 1000;

export function httpAgentsApi(options: {
  origin: string;
  renownUrl: string | undefined;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  openWindow?: (url: string) => void;
}): AgentsApi {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const routes = `${options.origin}/api/ticket-landia`;
  const headers = async () => {
    const token = await options.token();
    return {
      "content-type": "application/json",
      ...clientVersionHeaders,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  };
  async function route<T>(path: string, body?: unknown): Promise<T> {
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
        json.code ?? (response.status === 429 ? "RATE_LIMITED" : "UNKNOWN"),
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
      response = await fetchFn(`${options.origin}/graphql/ticket-landia`, {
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
    async usage(workspaceId) {
      const data = await graphql<{ agents: AgentUse[] }>(
        "query ($workspaceId: PHID!) { agents(workspaceId: $workspaceId) { id lastUsedAt } }",
        { workspaceId },
      );
      return data.agents;
    },
    open: (workspaceId, pairing) =>
      route("agents/pairings", { workspaceId, ...pairing }),
    pairing: (pairingId) =>
      route(`agents/pairings/${encodeURIComponent(pairingId)}`),
    async reject(pairingId) {
      await route(
        `agents/pairings/${encodeURIComponent(pairingId)}/reject`,
        {},
      );
    },
    async delegate(did) {
      // Renown's console flow delegates any did:key; Connect's own redirect
      // flow only its own (spikes/q08). Nothing on Connect's side reads the
      // result, so this waits for the session and approveAgent checks Renown.
      const renown = options.renownUrl;
      if (!renown)
        throw new IndexApiError("NETWORK", "No Renown is configured.");
      const session = crypto.randomUUID();
      const page = new URL("/console", renown);
      page.searchParams.set("session", session);
      page.searchParams.set("connect", did);
      page.searchParams.set("app", did);
      (options.openWindow ?? ((url) => window.open(url, "_blank", "noopener")))(
        page.toString(),
      );
      const deadline = Date.now() + RENOWN_WAIT_MS;
      while (Date.now() < deadline) {
        const answer = await fetchFn(
          new URL(`/api/console/session/${session}`, renown),
        )
          .then((response) => response.json() as Promise<{ status?: string }>)
          .catch(() => ({ status: "pending" }));
        if (answer.status === "ready") return;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new IndexApiError(
        "DELEGATION_MISSING",
        "Renown didn't approve the key in time.",
      );
    },
    async approve(input) {
      await graphql(
        "mutation ($input: ApproveAgentInput!) { approveAgent(input: $input) { id } }",
        { input },
      );
    },
    async revoke(workspaceId, agentId) {
      await graphql(
        "mutation ($workspaceId: PHID!, $agentId: OID!) { revokeAgent(workspaceId: $workspaceId, agentId: $agentId) }",
        { workspaceId, agentId },
      );
    },
  };
}
