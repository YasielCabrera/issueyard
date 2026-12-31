/**
 * What the Switchboard's agent routes answer the app: `agents/mine`,
 * `agents/incoming-pairings` and `bridge/tailnet`.
 */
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
