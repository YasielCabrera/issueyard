/**
 * An agent's grants (10 "Pairing"): one key, registered under one agent id
 * in each workspace of this Switchboard the member let it work in, each
 * entry with its own access level, GitHub switch, default project and the
 * projects it covers.
 */
import { denied, type ToolError } from "./errors.js";
import type { BridgeWorkspace } from "./pairings.js";
import { revokedAgentKeys } from "./revoked.js";
import { rosterRole } from "./roles.js";
import { grantedProjects, type GatewayDeps } from "./tools.js";
import { dropBatches } from "./writes.js";
import {
  loadWorkspace,
  projectsOf,
  type AgentRecord,
  type WorkspaceRecord,
} from "./world.js";

type Deps = Pick<GatewayDeps, "index" | "read">;

export const accessName = (access: AgentRecord["access"]) =>
  access === "READ_ONLY" ? "read-only" : "issues";

/**
 * Why the key's grant in `workspace` opens no session (10 "Expiry and
 * revocation"): revoked, expired, or its member left the workspace.
 */
export async function grantDenial(
  deps: Pick<GatewayDeps, "isMember">,
  workspace: WorkspaceRecord,
  agent: AgentRecord,
  now: Date,
): Promise<ToolError | undefined> {
  if (agent.revokedAt)
    return denied(
      "revoked",
      "This agent was revoked. Ask the member to pair it again in Settings → Your agents.",
    );
  if (agent.expiresAt && Date.parse(agent.expiresAt) <= now.getTime())
    return denied(
      "expired",
      "This agent's delegation expired. Renew it in Settings → Your agents, then call again.",
    );
  if (!(await deps.isMember(workspace, agent.onBehalfOf)))
    return denied(
      "revoked",
      "The member this agent acts for left the workspace.",
    );
  return undefined;
}

/** The workspaces this Switchboard owns, loaded. */
export async function ownedWorkspaces(
  deps: Deps,
  hostKey: string | undefined,
): Promise<WorkspaceRecord[]> {
  if (!hostKey) return [];
  const rows = await deps.index
    .selectFrom("workspaces")
    .select("id")
    .where("bot_app_key", "=", hostKey)
    .execute();
  const loaded = await Promise.all(
    rows.map(({ id }) => loadWorkspace(deps.read, deps.index, id)),
  );
  return loaded.filter(
    (workspace): workspace is WorkspaceRecord =>
      workspace !== undefined && workspace.switchboard.appKey === hostKey,
  );
}

const live = (agent: AgentRecord | undefined): agent is AgentRecord =>
  agent !== undefined && !agent.revokedAt;

/**
 * The workspaces of this Switchboard where `appKey` is a registered,
 * unrevoked agent, for the bridge, each with the unarchived projects its
 * grant covers that its member may read.
 */
export async function bridgeWorkspaces(
  deps: Deps,
  hostKey: string | undefined,
  appKey: string,
): Promise<BridgeWorkspace[]> {
  const granted: BridgeWorkspace[] = [];
  for (const workspace of await ownedWorkspaces(deps, hostKey)) {
    const agent = workspace.agents.find((entry) => entry.appKey === appKey);
    if (!live(agent)) continue;
    const projects = await grantedProjects(deps, workspace, agent);
    granted.push({
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      access: accessName(agent.access),
      projects: projects
        .filter((project) => !project.archived)
        .map((project) => ({ key: project.key, name: project.name })),
    });
  }
  return granted;
}

/** Whether `appKey` is still a live agent in a workspace other than `except`. */
export async function liveElsewhere(
  deps: Deps,
  appKey: string,
  except: string,
): Promise<boolean> {
  const row = await deps.index
    .selectFrom("agents")
    .select("workspace_id")
    .where("app_key", "=", appKey)
    .where("workspace_id", "!=", except)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * After `REVOKE_AGENT` in `workspaceId`: the agent's batches there go, and
 * once no workspace of this Switchboard grants the key any more, the
 * `agent-revocation` plugin refuses its bearer on every path but MCP (10
 * "Expiry and revocation"). While another workspace still grants it, the
 * MCP route refuses it in this one.
 */
export async function keyRevokedIn(
  deps: Deps & Pick<GatewayDeps, "db">,
  appKey: string,
  workspaceId: string,
): Promise<void> {
  await dropBatches(deps.db, appKey, workspaceId);
  if (!(await liveElsewhere(deps, appKey, workspaceId)))
    revokedAgentKeys().add(appKey);
}

export type MyAgents = {
  workspaces: {
    id: string;
    name: string;
    slug: string;
    role: "owner" | "admin" | "member";
    projects: { id: string; key: string; name: string }[];
  }[];
  agents: {
    id: string;
    label: string;
    appKey: string;
    client: string | null;
    expiresAt: string | null;
    grants: {
      workspaceId: string;
      access: "read-only" | "issues";
      mayPostToGitHub: boolean;
      defaultProjectId: string | null;
      /** Null: every project. */
      projectIds: string[] | null;
      revokedAt: string | null;
      lastUsedAt: string | null;
    }[];
  }[];
};

/**
 * `GET …/agents/mine` (Account → Your agents): the workspaces of this
 * Switchboard where `member` may grant an agent, and `member`'s agents with
 * their grant in each workspace.
 */
export async function myAgents(
  deps: Deps & Pick<GatewayDeps, "db">,
  hostKey: string | undefined,
  member: string,
): Promise<MyAgents> {
  const result: MyAgents = { workspaces: [], agents: [] };
  const byId = new Map<string, MyAgents["agents"][number]>();
  for (const workspace of await ownedWorkspaces(deps, hostKey)) {
    const role = await rosterRole(deps.read, workspace, member);
    if (!role) continue;
    if (role !== "guest") {
      const projects = await projectsOf(deps.index, workspace.id);
      result.workspaces.push({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        role,
        projects: projects
          .filter((project) => !project.archived)
          .map(({ id, key, name }) => ({ id, key, name })),
      });
    }
    const mine = workspace.agents.filter(
      (agent) => agent.onBehalfOf === member,
    );
    if (mine.length === 0) continue;
    const calls = await deps.db
      .selectFrom("agent_calls")
      .select(["agent_id", (eb) => eb.fn.max("at").as("at")])
      .where("workspace_id", "=", workspace.id)
      .groupBy("agent_id")
      .execute();
    const lastUsed = new Map(
      calls.map((row) => [row.agent_id, new Date(row.at)]),
    );
    for (const agent of mine) {
      let entry = byId.get(agent.id);
      if (!entry) {
        entry = {
          id: agent.id,
          label: agent.label,
          appKey: agent.appKey,
          client: agent.client ?? null,
          expiresAt: null,
          grants: [],
        };
        byId.set(agent.id, entry);
        result.agents.push(entry);
      }
      if (
        !agent.revokedAt &&
        agent.expiresAt &&
        (!entry.expiresAt || agent.expiresAt > entry.expiresAt)
      )
        entry.expiresAt = agent.expiresAt;
      entry.grants.push({
        workspaceId: workspace.id,
        access: accessName(agent.access),
        mayPostToGitHub: agent.mayPostToGitHub,
        defaultProjectId: agent.defaultProjectId ?? null,
        projectIds: agent.projectIds ? [...agent.projectIds] : null,
        revokedAt: agent.revokedAt ?? null,
        lastUsedAt: lastUsed.get(agent.id)?.toISOString() ?? null,
      });
    }
  }
  return result;
}
