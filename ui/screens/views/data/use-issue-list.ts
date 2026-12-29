// Loads a view's groups from the index (06 "What each layout requests"),
// pages a group on demand, refreshes on `indexChanges`, and overlays the
// user's own edits until the index reflects them (06 "Live refresh").
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { browserProfile } from "../../../lib/browser-profile.js";
import {
  IndexApiError,
  type IssueQuery,
  type IssueRow,
} from "../../../lib/index-api.js";
import { useReconnect } from "../../../lib/reconnect.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import {
  cellId,
  loadedFrom,
  settleOverlays,
  type LoadedGroup,
  type OverlayRow,
} from "../model/compose.js";
import { coalesce } from "../../../lib/coalesce.js";

export type ListStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "offline" }
  | { kind: "error"; code: string };

/** Board columns load 50 cards, swimlane cells 20 (06). */
export const firstPerGroup = (query: IssueQuery) =>
  query.subGroup === "NONE" ? 50 : 20;

const PAGE = 50;
const NO_GROUPS: LoadedGroup[] = [];
const COALESCE_MS = 250;
// A replica can list the drive before its workspace and roster are indexed.
// Show the refusal until a fresh authorized read succeeds, even on a drive
// with no further changes. Leave permanent errors to the Retry button.
const WORKSPACE_RETRIES_MS = [250, 1000, 3000, 7000];

function watchConnection(change: () => void) {
  if (!browserProfile()) return () => {};
  window.addEventListener("offline", change);
  window.addEventListener("online", change);
  return () => {
    window.removeEventListener("offline", change);
    window.removeEventListener("online", change);
  };
}
const isOffline = () => browserProfile() && navigator.onLine === false;

// Desktop can reach its local index with the network disconnected. A browser
// should immediately use the local copy, even before /home.json resolves.
function useListClient() {
  const api = useIndexApi();
  return useSyncExternalStore(watchConnection, isOffline, () => false)
    ? undefined
    : api;
}

/** Calls `refresh` for `indexChanges` batches that changed something, coalesced for 250 ms (06 "Live refresh"). */
export function useChangeFeed(
  workspaceId: string | undefined,
  refresh: () => void,
) {
  const client = useListClient();
  useEffect(() => {
    if (!client || !workspaceId) return;
    const feed = coalesce(refresh, COALESCE_MS);
    const stop = client.watchChanges({ workspaceId }, (batch) => {
      if (!batch.reset && batch.changes.length === 0) return;
      feed.change();
    });
    return () => {
      feed.stop();
      stop();
    };
  }, [client, workspaceId, refresh]);
}

export function useIssueList(query: IssueQuery | null) {
  const client = useListClient();
  const [groups, setGroups] = useState<LoadedGroup[]>([]);
  // The grouping the loaded groups were fetched for. Their keys name its
  // fields (`status:<id>`), so after a change of grouping they can't be
  // shown under the new one while it loads.
  const [loadedShape, setLoadedShape] = useState("");
  const shape = query
    ? JSON.stringify([query.workspaceId, query.group, query.subGroup])
    : "";
  const [status, setStatus] = useState<ListStatus>({ kind: "loading" });
  const [overlays, setOverlays] = useState<Map<string, OverlayRow>>(new Map());
  const queryKey = query ? JSON.stringify(query) : "";
  // Under sustained sync another read may already be running by the time
  // one resolves. Apply results in increasing order without waiting for the
  // last request of the burst. Even A → B → A starts a fresh sequence.
  const reads = useMemo(
    () => ({
      client,
      queryKey,
      issued: 0,
      applied: 0,
      active: false,
      retry: undefined as ReturnType<typeof setTimeout> | undefined,
    }),
    [client, queryKey],
  );
  const shown = loadedShape === shape ? groups : NO_GROUPS;
  const latest = useRef({ reads, groups: shown });
  latest.current = { reads, groups: shown };
  const paused = useRef(false);
  const pendingRefresh = useRef(false);

  const load = useCallback(
    async function fetchGroups(keepPages: boolean, attempt = 0) {
      if (!client || !query || !reads.active || latest.current.reads !== reads)
        return;
      clearTimeout(reads.retry);
      const turn = ++reads.issued;
      const stale = () =>
        !reads.active || latest.current.reads !== reads || turn < reads.applied;
      try {
        const fetched = await client.issueGroups({
          query,
          firstPerGroup: firstPerGroup(query),
        });
        if (stale()) return;
        reads.applied = turn;
        const next = fetched.map(loadedFrom);
        if (keepPages) {
          const loaded = latest.current.groups;
          // Columns scrolled past their first page keep their extra rows.
          for (const group of next) {
            const old = loaded.find(
              (g) =>
                cellId(g.key, g.subKey) === cellId(group.key, group.subKey),
            );
            if (old && old.rows.length > group.rows.length && group.hasMore) {
              const ids = new Set(group.rows.map((r) => r.id));
              group.rows.push(
                ...old.rows
                  .slice(group.rows.length)
                  .filter((r) => !ids.has(r.id)),
              );
              group.endCursor = old.endCursor;
              group.hasMore = old.hasMore;
            }
          }
        }
        setGroups(next);
        setLoadedShape(shape);
        setOverlays((current) =>
          settleOverlays(
            current,
            next.flatMap((g) => g.rows),
          ),
        );
        setStatus({ kind: "ready" });
      } catch (error) {
        if (stale()) return;
        reads.applied = turn;
        const code = error instanceof IndexApiError ? error.code : "UNKNOWN";
        if (
          code === "NOT_FOUND" ||
          code === "FORBIDDEN" ||
          code === "UNAUTHENTICATED"
        ) {
          setGroups([]);
          setOverlays(new Map());
        }
        setStatus(
          code === "NETWORK" ? { kind: "offline" } : { kind: "error", code },
        );
        if (
          turn === reads.issued &&
          attempt < WORKSPACE_RETRIES_MS.length &&
          error instanceof IndexApiError &&
          code === "NOT_FOUND" &&
          error.extensions.kind === "workspace"
        ) {
          reads.retry = setTimeout(
            () => void fetchGroups(false, attempt + 1),
            WORKSPACE_RETRIES_MS[attempt],
          );
        }
      }
    },
    // queryKey stands for query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, queryKey, reads, shape],
  );

  useEffect(() => {
    if (!client) {
      setStatus({ kind: "offline" });
      return;
    }
    if (!query) return;
    reads.active = true;
    setStatus((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    void load(false);
    return () => {
      reads.active = false;
      reads.applied = reads.issued + 1;
      clearTimeout(reads.retry);
    };
    // queryKey stands for query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, queryKey, load, reads]);

  const reload = useCallback(() => void load(false), [load]);
  useReconnect(status.kind === "offline" && !!client && !!query, reload);

  const refresh = useCallback(() => {
    if (paused.current) {
      pendingRefresh.current = true;
      return;
    }
    void load(true);
  }, [load]);

  useChangeFeed(query?.workspaceId, refresh);

  const loadMore = useCallback(
    async (key: string, subKey: string | null) => {
      if (!client || !query || !reads.active || latest.current.reads !== reads)
        return;
      const applied = reads.applied;
      const group = latest.current.groups.find(
        (g) => cellId(g.key, g.subKey) === cellId(key, subKey),
      );
      if (!group || !group.hasMore) return;
      const page = await client.listIssues({
        query,
        groupKey: key,
        subGroupKey: subKey,
        first: query.subGroup === "NONE" ? PAGE : 20,
        after: group.endCursor,
      });
      if (latest.current.reads !== reads || applied !== reads.applied) return;
      setGroups((current) =>
        current.map((g) => {
          if (g !== group) return g;
          const ids = new Set(g.rows.map((r) => r.id));
          return {
            ...g,
            rows: [...g.rows, ...page.rows.filter((r) => !ids.has(r.id))],
            endCursor: page.endCursor ?? null,
            hasMore: page.hasMore,
          };
        }),
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, queryKey, reads],
  );

  /** Shows `rows` as changed until the index reaches `operations` more operations on each. */
  const overlay = useCallback(
    (rows: readonly { row: IssueRow; operations: number }[]) => {
      setOverlays((current) => {
        const next = new Map(current);
        for (const { row, operations } of rows) {
          const previous = next.get(row.id);
          next.set(row.id, {
            row: { ...row, updatedAt: new Date().toISOString() },
            expectHead:
              (previous?.expectHead ?? row.headOperationIndex) + operations,
          });
        }
        return next;
      });
    },
    [],
  );

  /** Drops the overlays the index has caught up with, for lists that load their own rows. */
  const settle = useCallback((fresh: readonly IssueRow[]) => {
    setOverlays((current) => settleOverlays(current, fresh));
  }, []);

  const dropOverlay = useCallback((ids: readonly string[]) => {
    setOverlays((current) => {
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }, []);

  const pause = useCallback(
    (on: boolean) => {
      paused.current = on;
      if (!on && pendingRefresh.current) {
        pendingRefresh.current = false;
        void load(true);
      }
    },
    [load],
  );

  const rowsById = useMemo(() => {
    const map = new Map<string, IssueRow>();
    for (const group of shown)
      for (const row of group.rows) map.set(row.id, row);
    for (const [id, { row }] of overlays) map.set(id, row);
    return map;
  }, [shown, overlays]);

  return {
    groups: shown,
    overlays,
    status,
    rowsById,
    loadMore,
    refresh,
    overlay,
    settle,
    dropOverlay,
    pause,
    retry: () => void load(false),
  };
}

export type IssueList = ReturnType<typeof useIssueList>;
