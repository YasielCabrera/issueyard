// The initiative reads of 18 (`initiatives`, `initiative`) and the activity
// feed of a Progress tab, on the bare transport of ui/lib/index-graphql.tsx.
// Tests put a fake from testing/fake-initiatives-api.ts in its place.
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Priority } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { useIndexGraphql, type IndexGraphql } from "../../lib/index-graphql.js";
import { INITIATIVES_OPERATIONS } from "./operations.js";

export type InitiativeStatus =
  | "PROPOSED"
  | "PLANNED"
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELED";
export type Health = "ON_TRACK" | "AT_RISK" | "OFF_TRACK";
export type NoHealth = "NO_TARGET_DATE" | "NO_OPEN_WORK" | "STATUS";
export type InitiativeSort =
  | "PRIORITY"
  | "TARGET"
  | "PROGRESS"
  | "HEALTH"
  | "TITLE"
  | "OWNER";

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

export type InitiativeRow = {
  id: string;
  title: string;
  status: InitiativeStatus;
  ownerAddress: string | null;
  priority: Priority;
  startDate: string | null;
  targetDate: string | null;
  createdAt: string;
  projectIds: string[];
  progress: Progress;
  health: Health | null;
  noHealth: NoHealth | null;
  elapsed: number | null;
};

export type InitiativePage = {
  rows: InitiativeRow[];
  endCursor: string | null;
  hasMore: boolean;
  statusCounts: { status: InitiativeStatus; count: number }[];
};

export type InitiativeDetailData = {
  initiative: InitiativeRow;
  byProject: { projectId: string; progress: Progress }[];
};

export type FeedRow = {
  id: string;
  ticketId: string;
  ticketKey: string | null;
  ticketTitle: string;
  type: string;
  family: string;
  actor: {
    kind: string;
    address: string | null;
    agentId: string | null;
    label: string | null;
  };
  at: string;
  summary: Record<string, unknown>;
};

export type ListInput = {
  workspaceId: string;
  projectId?: string | null;
  status?: InitiativeStatus[] | null;
  ids?: string[] | null;
  sort?: InitiativeSort;
  direction?: "ASC" | "DESC";
  first?: number;
  after?: string | null;
};

export interface InitiativesApi {
  list(input: ListInput): Promise<InitiativePage>;
  detail(workspaceId: string, id: string): Promise<InitiativeDetailData | null>;
  activity(
    workspaceId: string,
    initiativeId: string,
    first: number,
  ): Promise<FeedRow[]>;
  /** Calls `onChange` when tickets or initiatives of the workspace change; returns the stop function. */
  watch(workspaceId: string, onChange: () => void): () => void;
}

const today = () => new Date().toISOString().slice(0, 10);

export function graphqlInitiativesApi(
  send: IndexGraphql,
  watch: InitiativesApi["watch"] = () => () => undefined,
): InitiativesApi {
  return {
    async list(input) {
      const data = await send<{ initiatives: InitiativePage }>(
        INITIATIVES_OPERATIONS.initiatives,
        { ...input },
      );
      return data.initiatives;
    },
    async detail(workspaceId, id) {
      const data = await send<{ initiative: InitiativeDetailData | null }>(
        INITIATIVES_OPERATIONS.initiative,
        { workspaceId, id },
      );
      return data.initiative;
    },
    async activity(workspaceId, initiativeId, first) {
      const data = await send<{ activityFeed: { rows: FeedRow[] } }>(
        INITIATIVES_OPERATIONS.initiativeActivity,
        {
          query: {
            workspaceId,
            filters: {
              version: 1,
              match: "all",
              conditions: [
                {
                  id: "initiative",
                  field: "initiative",
                  op: "is",
                  values: [initiativeId],
                },
              ],
            },
            today: today(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
          first,
        },
      );
      return data.activityFeed.rows;
    },
    watch,
  };
}

const ApiContext = createContext<InitiativesApi | null>(null);

/** Puts `api` in place of the Switchboard's index subgraph, for tests. */
export function InitiativesApiProvider(props: {
  api: InitiativesApi;
  children: ReactNode;
}) {
  return createElement(
    ApiContext.Provider,
    { value: props.api },
    props.children,
  );
}

/** The initiative reads, or undefined while Connect has no Switchboard. */
export function useInitiativesApi(): InitiativesApi | undefined {
  const provided = useContext(ApiContext);
  const send = useIndexGraphql();
  const index = useIndexApi();
  return useMemo(
    () =>
      provided ??
      (send
        ? graphqlInitiativesApi(send, (workspaceId, onChange) =>
            index
              ? index.watchChanges({ workspaceId }, (batch) => {
                  if (
                    batch.reset ||
                    batch.changes.some(
                      (c) => c.kind === "INITIATIVE" || c.kind === "TICKET",
                    )
                  )
                    onChange();
                })
              : () => undefined,
          )
        : undefined),
    [provided, send, index],
  );
}

const REFRESH_MS = 250;

export type Read<T> =
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; data: T };

/**
 * One read, loaded again when `key` changes or the workspace reports a
 * change. It keeps the last data while a reload runs and after one fails.
 */
export function useInitiativeRead<T>(
  api: InitiativesApi | undefined,
  workspaceId: string | undefined,
  key: string,
  load: (api: InitiativesApi) => Promise<T>,
): Read<T> {
  const [state, setState] = useState<Read<T>>({ status: "loading" });
  const [changed, setChanged] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!api) return;
    let live = true;
    loader.current(api).then(
      (data) => live && setState({ status: "ready", data }),
      () =>
        live &&
        setState((previous) =>
          previous.status === "ready"
            ? previous
            : {
                status: "error",
                retry: () => setChanged((n) => n + 1),
              },
        ),
    );
    return () => {
      live = false;
    };
  }, [api, key, changed]);
  useEffect(() => {
    if (!api || !workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = api.watch(workspaceId, () => {
      clearTimeout(timer);
      timer = setTimeout(() => setChanged((n) => n + 1), REFRESH_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [api, workspaceId]);
  return state;
}
