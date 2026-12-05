/**
 * Workspace, project and ticket states shaped like 03, and the operations
 * that carry them, for index and subgraph tests that run before the Models
 * lane's reducers exist. Each document is born with its type's template, as
 * 04 "Building and adopting a policy" requires.
 */
import type { OperationWithContext } from "document-model";
import type { StoredDocument } from "../../../processors/shared/index.js";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { projectPolicy } from "../../../document-models/project/policy.js";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import { ticketPolicy } from "../../../document-models/ticket/policy.js";
import { workspacePolicy } from "../../../document-models/workspace/policy.js";
import { ALICE, ALICE_KEY, BOT_ADDRESS, BOT_KEY, fixture } from "./fixtures.js";

export const ROSTERS: RosterIds = {
  owners: "roster-owners",
  admins: "roster-admins",
  members: "roster-members",
  guests: "roster-guests",
  bots: "roster-bots",
};

export const STATUSES = [
  ["backlog", "Backlog", "BACKLOG"],
  ["todo", "Todo", "UNSTARTED"],
  ["progress", "In Progress", "STARTED"],
  ["review", "In Review", "STARTED"],
  ["done", "Done", "COMPLETED"],
  ["canceled", "Canceled", "CANCELED"],
].map(([id, name, category], index) => ({
  id,
  name,
  category,
  color: "#71717a",
  isDefault: index !== 3,
  closeReason: null,
  collapsedByDefault: false,
}));

const member = { address: ALICE, appKey: ALICE_KEY };

export type Docs = ReturnType<typeof documents>;

type ProjectDraft = {
  key: string;
  statuses: typeof STATUSES;
  labels: { id: string; name: string; color: string; groupId: null }[];
  numberFloor: number;
  [field: string]: unknown;
};

export type PlanDraft = {
  ticketId: string;
  number: number | null;
  title: string;
  body: string;
  revision: number;
  revisionId: string;
  reviewStatus: string;
  status: string;
  comments: {
    id: string;
    parentId: string | null;
    deletedAt: string | null;
    resolvedAt: string | null;
  }[];
  updatedAt: string;
  [field: string]: unknown;
};

export type TicketDraft = {
  projectId: string;
  number: number | null;
  formerNumbers: { projectId: string; number: number; reason: string }[];
  title: string;
  statusId: string;
  sortKey: string;
  priority: string;
  assignees: { address?: string; githubLogin?: string }[];
  labelIds: string[];
  parentId: string | null;
  relations: {
    id: string;
    kind: string;
    targetTicketId: string;
    createdAt: string;
  }[];
  comments: {
    id: string;
    body: string;
    deletedAt: string | null;
    redactedAt?: string | null;
  }[];
  archivedAt: string | null;
  [field: string]: unknown;
};

/** One workspace in drive `driveId`, with mutable states and operation builders. */
export function documents(workspaceId = "w1", driveId = "drive-w1") {
  const workspace = {
    name: "Acme",
    slug: "acme",
    switchboard: { address: BOT_ADDRESS, appKey: BOT_KEY, url: null },
    formerSwitchboards: [],
    projects: [] as unknown[],
    members: [
      {
        id: "m1",
        address: ALICE,
        handle: "alice",
        displayName: "Alice",
        avatarUrl: null,
        githubLogin: null,
        githubUserId: null,
        autoWatch: null,
        joinedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    rosters: ROSTERS,
    agents: [],
    githubConnections: [],
    settings: { defaultProjectId: null, autoWatch: true },
  };
  const projects = new Map<string, ProjectDraft>();
  const tickets = new Map<string, TicketDraft>();
  const plans = new Map<string, PlanDraft>();
  const drives = new Map<string, string>([[workspaceId, driveId]]);

  const auth = (policy: { grants: unknown[]; creator?: unknown }) => ({
    auth: { grants: policy.grants, creator: policy.creator ?? null },
  });

  return {
    workspaceId,
    driveId,
    workspace,
    projects,
    tickets,
    plans,
    drives,
    resolver: {
      driveOf: (id: string) => Promise.resolve(drives.get(id) ?? driveId),
      // Tickets only: a plan's index rows read its ticket's attachments.
      read: (id: string) =>
        Promise.resolve(
          tickets.has(id)
            ? ({
                state: { global: structuredClone(tickets.get(id)) },
              } as unknown as StoredDocument)
            : undefined,
        ),
    },

    initWorkspace(): OperationWithContext {
      return fixture({
        documentId: workspaceId,
        documentType: "ticket-landia/workspace",
        type: "INIT_WORKSPACE",
        state: structuredClone(workspace),
        scopes: auth(workspacePolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    initProject(id: string, key: string, options: { index?: number } = {}) {
      const state: ProjectDraft = {
        workspaceId,
        key,
        rosterId: null,
        name: `Project ${key}`,
        description: null,
        icon: null,
        color: null,
        leadAddress: null,
        archivedAt: null,
        restricted: false,
        features: {
          cycles: false,
          initiatives: true,
          estimates: false,
          subTickets: true,
        },
        statuses: structuredClone(STATUSES),
        deletedStatuses: [],
        labels: [] as {
          id: string;
          name: string;
          color: string;
          groupId: null;
        }[],
        labelGroups: [],
        cycles: [],
        repositories: [],
        numberFloor: 0,
        syncStatus: [],
      };
      projects.set(id, state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/project",
        type: "INIT_PROJECT",
        index: options.index,
        state: structuredClone(state),
        scopes: auth(projectPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    /** An operation on a project after `change` edits its state. */
    projectOp(
      id: string,
      type: string,
      change: (state: ProjectDraft) => void,
      input: unknown = {},
    ) {
      const state = projects.get(id)!;
      change(state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/project",
        type,
        input,
        state: structuredClone(state),
        scopes: auth(projectPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    initTicket(
      id: string,
      projectId: string,
      options: {
        title?: string;
        signer?: { address: string | null; appKey: string };
        policy?: { grants: unknown[]; creator?: unknown };
        input?: Record<string, unknown>;
        createdBy?: Record<string, unknown>;
        createdAt?: string;
        at?: string;
      } = {},
    ) {
      const signer = options.signer ?? member;
      const state: TicketDraft = {
        projectId,
        number: null,
        formerNumbers: [],
        source: "NATIVE",
        title: options.title ?? `Ticket ${id}`,
        description: "",
        descriptionRevision: 0,
        descriptionRevisionId: "r0",
        statusId: "todo",
        sortKey: "a0",
        priority: "NONE",
        assignees: [],
        agent: null,
        labelIds: [] as string[],
        estimate: null,
        startDate: null,
        dueDate: null,
        cycleId: null,
        initiativeId: null,
        parentId: null,
        relations: [],
        links: [] as unknown[],
        linkTombstones: [],
        comments: [],
        attachments: [] as unknown[],
        watchers: [] as unknown[],
        plans: [],
        publishRequest: null,
        github: null,
        archivedAt: null,
        createdAt:
          options.createdAt ?? options.at ?? "2026-01-01T00:00:00.000Z",
        createdBy: options.createdBy ?? {
          address: signer.address,
          appKey: signer.appKey,
        },
      };
      tickets.set(id, state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/ticket",
        type: "INIT_TICKET",
        input: { projectId, title: state.title, ...options.input },
        signer,
        at: options.at,
        state: structuredClone(state),
        scopes: auth(options.policy ?? ticketPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    /** An operation on a ticket after `change` edits its state. */
    ticketOp(
      id: string,
      type: string,
      change: (state: TicketDraft) => void,
      options: {
        input?: unknown;
        signer?: { address: string | null; appKey: string };
        error?: string;
        at?: string;
      } = {},
    ) {
      const state = tickets.get(id)!;
      if (!options.error) change(state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/ticket",
        type,
        input: options.input ?? {},
        signer:
          options.signer ??
          (type === "ASSIGN_NUMBER" || type === "RENUMBER"
            ? { address: BOT_ADDRESS, appKey: BOT_KEY }
            : member),
        error: options.error,
        at: options.at,
        state: structuredClone(state),
        scopes: auth(ticketPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    assignNumber(id: string, number: number) {
      const projectId = tickets.get(id)!.projectId;
      return this.ticketOp(
        id,
        "ASSIGN_NUMBER",
        (state) => (state.number = number),
        {
          input: { number, projectId },
        },
      );
    },

    initPlan(
      id: string,
      ticketId: string,
      options: {
        title?: string;
        body?: string;
        signer?: { address: string | null; appKey: string };
        input?: Record<string, unknown>;
        at?: string;
      } = {},
    ) {
      const at = options.at ?? "2026-01-01T00:00:00.000Z";
      const state: PlanDraft = {
        ticketId,
        number: null,
        title: options.title ?? `Plan ${id}`,
        body: options.body ?? "",
        revision: 1,
        revisionId: `${id}-r1`,
        reviewStatus: "DRAFT",
        status: "ACTIVE",
        comments: [],
        updatedAt: at,
      };
      plans.set(id, state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/plan",
        type: "INIT_PLAN",
        input: {
          ticketId,
          title: state.title,
          body: state.body,
          revisionId: state.revisionId,
          ...options.input,
        },
        signer: options.signer ?? member,
        at,
        state: structuredClone(state),
        scopes: auth(planPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    /** An operation on a plan after `change` edits its state; none on `error`. */
    planOp(
      id: string,
      type: string,
      change: (state: PlanDraft) => void,
      options: {
        input?: Record<string, unknown>;
        signer?: { address: string | null; appKey: string };
        error?: string;
        at?: string;
      } = {},
    ) {
      const state = plans.get(id)!;
      if (!options.error) change(state);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/plan",
        type,
        input: options.input ?? {},
        signer: options.signer ?? member,
        error: options.error,
        at: options.at,
        state: structuredClone(state),
        scopes: auth(planPolicy(ROSTERS, BOT_ADDRESS)),
      });
    },

    deletePlan(id: string) {
      plans.delete(id);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/plan",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: id },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
      });
    },

    deleteTicket(id: string) {
      tickets.delete(id);
      return fixture({
        documentId: id,
        documentType: "ticket-landia/ticket",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: id },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
      });
    },
  };
}
