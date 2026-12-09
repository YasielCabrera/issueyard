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

export type IssueCycles = {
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
  unfinishedIssueIds(projectId: string, cycleId: string): Promise<string[]>;
  /** The keys of issues, by id; an issue without a key is left out. */
  issueKeys(ids: readonly string[]): Promise<Record<string, string>>;
  cycleAssignees(
    projectId: string,
    cycleId: string,
  ): Promise<AssigneeProgress[]>;
  issueCycles(issueId: string): Promise<IssueCycles>;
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
    unfinishedIssueIds: async (projectId, cycleId) =>
      (
        await send<{ unfinishedIssueIds: string[] }>(ops.unfinishedIssueIds, {
          workspaceId,
          projectId,
          cycleId,
        })
      ).unfinishedIssueIds,
    issueKeys: async (ids) =>
      Object.fromEntries(
        (
          await send<{ issuesByIds: { id: string; key: string | null }[] }>(
            ops.issueKeys,
            { workspaceId, ids },
          )
        ).issuesByIds.flatMap((row) => (row.key ? [[row.id, row.key]] : [])),
      ),
    cycleAssignees: async (projectId, cycleId) =>
      (
        await send<{ cycleAssignees: AssigneeProgress[] }>(ops.cycleAssignees, {
          workspaceId,
          projectId,
          cycleId,
        })
      ).cycleAssignees,
    issueCycles: async (issueId) =>
      (
        await send<{ issueCycles: IssueCycles }>(ops.issueCycles, {
          workspaceId,
          issueId,
        })
      ).issueCycles,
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
