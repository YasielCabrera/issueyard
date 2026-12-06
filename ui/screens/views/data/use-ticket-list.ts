// Loads a view's groups from the index (06 "What each layout requests"),
// pages a group on demand, refreshes on `indexChanges`, and overlays the
// user's own edits until the index reflects them (06 "Live refresh").
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IndexApiError,
  type TicketQuery,
  type TicketRow,
} from "../../../lib/index-api.js";
import { useReconnect } from "../../../lib/reconnect.js";
import { useRecordRecentTicket } from "../../../lib/recent-tickets.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import {
  cellId,
  loadedFrom,
  settleOverlays,
  type LoadedGroup,
  type OverlayRow,
} from "../model/compose.js";

export type ListStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "offline" }
  | { kind: "error"; code: string };

/** Board columns load 50 cards, swimlane cells 20 (06). */
export const firstPerGroup = (query: TicketQuery) =>
  query.subGroup === "NONE" ? 50 : 20;

const PAGE = 50;
const NO_GROUPS: LoadedGroup[] = [];
const COALESCE_MS = 250;

/** Calls `refresh` 250 ms after the last `indexChanges` batch that changed something (06 "Live refresh"). */
export function useChangeFeed(
  workspaceId: string | undefined,
  refresh: () => void,
) {
  const client = useIndexApi();
  useEffect(() => {
    if (!client || !workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.watchChanges({ workspaceId }, (batch) => {
      if (!batch.reset && batch.changes.length === 0) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, COALESCE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [client, workspaceId, refresh]);
}

export function useTicketList(query: TicketQuery | null) {
  const client = useIndexApi();
  const [groups, setGroups] = useState<LoadedGroup[]>([]);
  // The grouping the loaded groups were fetched for. Their keys name its
  // fields (`status:<id>`), so after a change of grouping they can't be
  // shown under the new one while it loads.
  const [loadedShape, setLoadedShape] = useState("");
  const shape = query ? `${query.group}/${query.subGroup}` : "";
  const [status, setStatus] = useState<ListStatus>({ kind: "loading" });
  const [overlays, setOverlays] = useState<Map<string, OverlayRow>>(new Map());
  const queryKey = query ? JSON.stringify(query) : "";
  const latest = useRef({ queryKey, groups });
  latest.current = { queryKey, groups };
  const paused = useRef(false);
  const pendingRefresh = useRef(false);

  const load = useCallback(
    async (keepPages: boolean) => {
      if (!client || !query) return;
      const key = JSON.stringify(query);
      try {
        const loaded = latest.current.groups;
        const fetched = await client.ticketGroups({
          query,
          firstPerGroup: firstPerGroup(query),
        });
        if (latest.current.queryKey !== key) return;
        const next = fetched.map(loadedFrom);
        if (keepPages) {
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
        setLoadedShape(`${query.group}/${query.subGroup}`);
        setOverlays((current) =>
          settleOverlays(
            current,
            next.flatMap((g) => g.rows),
          ),
        );
        setStatus({ kind: "ready" });
      } catch (error) {
        if (latest.current.queryKey !== key) return;
        const code = error instanceof IndexApiError ? error.code : "UNKNOWN";
        setStatus(
          code === "NETWORK" ? { kind: "offline" } : { kind: "error", code },
        );
      }
    },
    // queryKey stands for query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, queryKey],
  );

  useEffect(() => {
    if (!client) {
      setStatus({ kind: "offline" });
      return;
    }
    if (!query) return;
    setStatus((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    void load(false);
    // queryKey stands for query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, queryKey, load]);

  const reload = useCallback(() => void load(false), [load]);
  useReconnect(status.kind === "offline" && !!client && !!query, reload);
  useRecordRecentTicket();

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
      if (!client || !query) return;
      const group = latest.current.groups.find(
        (g) => cellId(g.key, g.subKey) === cellId(key, subKey),
      );
      if (!group || !group.hasMore) return;
      const page = await client.listTickets({
        query,
        groupKey: key,
        subGroupKey: subKey,
        first: query.subGroup === "NONE" ? PAGE : 20,
        after: group.endCursor,
      });
      setGroups((current) =>
        current.map((g) => {
          if (cellId(g.key, g.subKey) !== cellId(key, subKey)) return g;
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
    [client, queryKey],
  );

  /** Shows `rows` as changed until the index reaches `operations` more operations on each. */
  const overlay = useCallback(
    (rows: readonly { row: TicketRow; operations: number }[]) => {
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
  const settle = useCallback((fresh: readonly TicketRow[]) => {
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

  const shown = loadedShape === shape ? groups : NO_GROUPS;
  const rowsById = useMemo(() => {
    const map = new Map<string, TicketRow>();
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

export type TicketList = ReturnType<typeof useTicketList>;
