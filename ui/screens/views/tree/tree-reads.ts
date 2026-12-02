// The two index queries the lists need beyond ui/lib/index-client.ts:
// `ticketChildren` for nested sub-tickets and `ticketRelations` for relation
// rows (06 "Sub-ticket rows", 18 "Schema"). Tests provide a fake through
// TreeReadsProvider; the app asks the same Switchboard as the index client.
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { createContext, useContext, useMemo } from "react";
import { localSwitchboardOrigin } from "../../../lib/first-run.js";
import {
  IndexError,
  type StatusCategory,
  type TicketRef,
  type TicketRow,
} from "../../../lib/index-client.js";

export type RelationKind = "BLOCKS" | "RELATES" | "DUPLICATES";

export type RelationRow = {
  id: string;
  kind: RelationKind;
  source: TicketRef;
  target: TicketRef;
  sourceStatusCategory: StatusCategory;
  targetStatusCategory: StatusCategory;
};

export interface TreeReads {
  /** ≤ 100 parents; rows by parent, then sortKey; 100 per parent. */
  ticketChildren(
    workspaceId: string,
    parentIds: string[],
    includeArchived: boolean,
  ): Promise<TicketRow[]>;
  /** ≤ 500 ids; rows where an id is the source or the target. */
  ticketRelations(
    workspaceId: string,
    ticketIds: string[],
  ): Promise<RelationRow[]>;
}

const ROW = `
  id projectId number key title statusId statusCategory priority sortKey
  assignees { address githubLogin } agentId labelIds estimate startDate dueDate
  cycleId initiativeId parentId parentChain { id key title }
  childCount childDoneCount relationCount blocked source githubRepo
  githubNumber githubState hasConflict prStates planCount readyPlanCount
  openPlanCommentCount commentCount createdAt createdBy createdByKind
  updatedAt statusEnteredAt archivedAt headOperationIndex`;
const REF = "id key title";

export const TREE_DOCUMENTS = {
  ticketChildren: `query TicketChildren($workspaceId: PHID!, $parentIds: [PHID!]!, $includeArchived: Boolean!) {
    ticketChildren(workspaceId: $workspaceId, parentIds: $parentIds, includeArchived: $includeArchived) { ${ROW} }
  }`,
  ticketRelations: `query TicketRelations($workspaceId: PHID!, $ticketIds: [PHID!]!) {
    ticketRelations(workspaceId: $workspaceId, ticketIds: $ticketIds) {
      id kind sourceStatusCategory targetStatusCategory source { ${REF} } target { ${REF} }
    }
  }`,
} as const;

export function createHttpTreeReads(
  origin: string,
  token: () => Promise<string | undefined>,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): TreeReads {
  async function request<T>(document: string, variables: object) {
    const bearer = await token();
    const response = await fetchFn(`${origin}/graphql/ticket-landia`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ query: document, variables }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: T;
      errors?: { message: string; extensions?: { code?: unknown } }[];
    };
    const error = body.errors?.[0];
    if (error)
      throw new IndexError(
        typeof error.extensions?.code === "string"
          ? error.extensions.code
          : "UNKNOWN",
        error.message,
      );
    if (!response.ok || !body.data)
      throw new IndexError("UNKNOWN", `HTTP ${response.status}`);
    return body.data;
  }
  return {
    async ticketChildren(workspaceId, parentIds, includeArchived) {
      if (parentIds.length === 0) return [];
      const data = await request<{ ticketChildren: TicketRow[] }>(
        TREE_DOCUMENTS.ticketChildren,
        { workspaceId, parentIds, includeArchived },
      );
      return data.ticketChildren;
    },
    async ticketRelations(workspaceId, ticketIds) {
      if (ticketIds.length === 0) return [];
      const data = await request<{ ticketRelations: RelationRow[] }>(
        TREE_DOCUMENTS.ticketRelations,
        { workspaceId, ticketIds },
      );
      return data.ticketRelations;
    },
  };
}

const Context = createContext<TreeReads | null>(null);
export const TreeReadsProvider = Context.Provider;

/** The provided reads, else the local Switchboard's; null without one. */
export function useTreeReads(): TreeReads | null {
  const provided = useContext(Context);
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const http = useMemo(
    () =>
      origin ? createHttpTreeReads(origin, ambientRenownTokenProvider) : null,
    [origin],
  );
  return provided ?? http;
}
