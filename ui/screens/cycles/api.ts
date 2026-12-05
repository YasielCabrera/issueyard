import { createContext, useContext, useMemo } from "react";
import { useIndexGraphql, type IndexGraphql } from "../../lib/index-graphql.js";
import { CYCLES_OPERATIONS } from "./operations.js";

export type CycleState = "UPCOMING" | "ACTIVE" | "COMPLETED";

export type Progress = {
  total: number;
  completed: number;
  canceled: number;
  started: number;
  totalPoints: number;
  completedPoints: number;
  canceledPoints: number;
  startedPoints: number;
  unestimated: number;
};

export type CycleRow = {
  id: string;
  projectId: string;
  name: string;
  startDate: string;
  endDate: string;
  completedAt: string | null;
  state: CycleState;
  progress: Progress;
  unfinished: number;
};

export type CyclePage = {
  rows: CycleRow[];
  endCursor: string | null;
  hasMore: boolean;
  totalCount: number;
};

export type ScopeNumbers = {
  scope: number;
  started: number;
  completed: number;
  canceled: number;
  addedAfterStart: number;
  removed: number;
  carriedOverIn: number;
  leftUnfinished: number | null;
};

export type CycleDetail = {
  cycle: CycleRow;
  count: ScopeNumbers;
  points: ScopeNumbers;
};

export type AssigneeProgress = {
  assignee: { address: string | null; githubLogin: string | null } | null;
  total: number;
  completed: number;
  points: number;
  completedPoints: number;
};

export type TicketCycles = {
  stretches: { cycleId: string; enteredAt: string; leftAt: string | null }[];
  cycleIds: string[];
  carriedOver: number;
};

export type CyclesApi = {
  cycles(
    projectId: string,
    group: "PLANNED" | "COMPLETED",
    after?: string | null,
  ): Promise<CyclePage>;
  cycle(projectId: string, id: string): Promise<CycleDetail | null>;
  unfinishedTicketIds(projectId: string, cycleId: string): Promise<string[]>;
  /** The keys of tickets, by id; a ticket without a key is left out. */
  ticketKeys(ids: readonly string[]): Promise<Record<string, string>>;
  cycleAssignees(
    projectId: string,
    cycleId: string,
  ): Promise<AssigneeProgress[]>;
  ticketCycles(ticketId: string): Promise<TicketCycles>;
};

/** The index subgraph's cycle fields over the screen's own transport. */
export function graphqlCyclesApi(
  send: IndexGraphql,
  workspaceId: string,
): CyclesApi {
  const ops = CYCLES_OPERATIONS;
  return {
    cycles: async (projectId, group, after = null) =>
      (
        await send<{ cycles: CyclePage }>(ops.cycles, {
          workspaceId,
          projectId,
          group,
          first: 20,
          after,
        })
      ).cycles,
    cycle: async (projectId, id) =>
      (
        await send<{ cycle: CycleDetail | null }>(ops.cycle, {
          workspaceId,
          projectId,
          id,
        })
      ).cycle,
    unfinishedTicketIds: async (projectId, cycleId) =>
      (
        await send<{ unfinishedTicketIds: string[] }>(ops.unfinishedTicketIds, {
          workspaceId,
          projectId,
          cycleId,
        })
      ).unfinishedTicketIds,
    ticketKeys: async (ids) =>
      Object.fromEntries(
        (
          await send<{ ticketsByIds: { id: string; key: string | null }[] }>(
            ops.ticketKeys,
            { workspaceId, ids },
          )
        ).ticketsByIds.flatMap((row) => (row.key ? [[row.id, row.key]] : [])),
      ),
    cycleAssignees: async (projectId, cycleId) =>
      (
        await send<{ cycleAssignees: AssigneeProgress[] }>(ops.cycleAssignees, {
          workspaceId,
          projectId,
          cycleId,
        })
      ).cycleAssignees,
    ticketCycles: async (ticketId) =>
      (
        await send<{ ticketCycles: TicketCycles }>(ops.ticketCycles, {
          workspaceId,
          ticketId,
        })
      ).ticketCycles,
  };
}

const CyclesApiContext = createContext<CyclesApi | null>(null);
export const CyclesApiProvider = CyclesApiContext.Provider;

/** The cycle client for a workspace: a test's provider, else the Switchboard's index; undefined offline. */
export function useCyclesApi(workspaceId: string): CyclesApi | undefined {
  const provided = useContext(CyclesApiContext);
  const send = useIndexGraphql();
  return useMemo(
    () => provided ?? (send ? graphqlCyclesApi(send, workspaceId) : undefined),
    [provided, send, workspaceId],
  );
}
