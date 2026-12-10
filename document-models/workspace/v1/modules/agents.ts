import { ph } from "document-model";
import { AgentAccess, at } from "../../../shared/types.js";
import { normalizeAddress } from "../../../shared/rules.js";
import { AgentEntryInput, workspaceModel } from "../definition.js";

const AgentNotFound = { code: "AGENT_NOT_FOUND" };

type Agent = {
  id: string;
  label: string;
  appKey: string;
  onBehalfOf: string;
  access: "READ_ONLY" | "ISSUES";
  mayPostToGitHub: boolean;
  client: string | null | undefined;
  defaultProjectId: string | null | undefined;
  /** Null: every project of the workspace. */
  projectIds: string[] | null | undefined;
  createdAt: string;
  expiresAt: string | null | undefined;
  revokedAt: string | null | undefined;
};

function stored(
  entry: {
    id: string;
    label: string;
    appKey: string;
    onBehalfOf: string;
    access: Agent["access"];
    mayPostToGitHub: boolean;
    createdAt: string;
  } & Partial<
    Pick<
      Agent,
      "client" | "defaultProjectId" | "projectIds" | "expiresAt" | "revokedAt"
    >
  >,
): Agent {
  return {
    id: entry.id,
    label: entry.label,
    appKey: entry.appKey,
    onBehalfOf: normalizeAddress(entry.onBehalfOf),
    access: entry.access,
    mayPostToGitHub: entry.mayPostToGitHub,
    client: entry.client ?? null,
    defaultProjectId: entry.defaultProjectId ?? null,
    projectIds: entry.projectIds ? [...entry.projectIds] : null,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt ?? null,
    revokedAt: entry.revokedAt ?? null,
  };
}

function sameProjects(
  left: Agent["projectIds"],
  right: Agent["projectIds"],
): boolean {
  if (!left || !right) return !left === !right;
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

function sameAgent(left: Agent, right: Agent): boolean {
  return (
    left.id === right.id &&
    left.label === right.label &&
    left.appKey === right.appKey &&
    left.onBehalfOf === right.onBehalfOf &&
    left.access === right.access &&
    left.mayPostToGitHub === right.mayPostToGitHub &&
    left.client === right.client &&
    left.defaultProjectId === right.defaultProjectId &&
    sameProjects(left.projectIds, right.projectIds) &&
    left.createdAt === right.createdAt &&
    left.expiresAt === right.expiresAt &&
    left.revokedAt === right.revokedAt
  );
}

export const workspaceAgents = workspaceModel.module("agents", {
  operations: ({ global }) => ({
    registerAgent: global({
      input: ph.input({
        fields: {
          entry: ph.ref(AgentEntryInput, { required: true }),
          at: at(),
        },
      }),
      errors: { DuplicateAgentKey: { code: "DUPLICATE_AGENT_KEY" } },
      reduce(state, input, { errors }) {
        const next = stored(input.entry);
        const existing = state.agents.find(
          (agent) => agent.id === next.id || agent.appKey === next.appKey,
        );
        if (existing) {
          if (!sameAgent(existing, next)) throw new errors.DuplicateAgentKey();
          return;
        }
        state.agents.push(next);
      },
    }),

    updateAgent: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          label: ph.String(),
          access: ph.ref(AgentAccess),
          mayPostToGitHub: ph.Boolean(),
          defaultProjectId: ph.PHID(),
          projectIds: ph.list(ph.PHID({ required: true })),
          expiresAt: ph.DateTime(),
          at: at(),
        },
      }),
      errors: { AgentNotFound },
      reduce(state, input, { errors }) {
        const agent = state.agents.find((item) => item.id === input.id);
        if (!agent) throw new errors.AgentNotFound();
        if (input.label != null) agent.label = input.label;
        if (input.access != null) agent.access = input.access;
        if (input.mayPostToGitHub != null) {
          agent.mayPostToGitHub = input.mayPostToGitHub;
        }
        if (input.defaultProjectId !== undefined) {
          agent.defaultProjectId = input.defaultProjectId;
        }
        if (input.projectIds !== undefined) {
          agent.projectIds = input.projectIds ? [...input.projectIds] : null;
        }
        if (input.expiresAt !== undefined) agent.expiresAt = input.expiresAt;
      },
    }),

    revokeAgent: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { AgentNotFound },
      reduce(state, input, { errors }) {
        const agent = state.agents.find((item) => item.id === input.id);
        if (!agent) throw new errors.AgentNotFound();
        agent.revokedAt ??= input.at;
      },
    }),
  }),
});
