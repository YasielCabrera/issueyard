// The requests of the timeline and calendar (06 "What each layout requests"):
// a paged `listTickets` and a group count, both refetched on `indexChanges`
// and settling the view's overlay rows as the index reaches them.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TicketQuery, TicketRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { useView } from "../view-context.js";
import { useChangeFeed } from "./use-ticket-list.js";

const MAX_PAGE = 500;

type Pages = { rows: TicketRow[]; cursor: string | null; hasMore: boolean };
const NONE: Pages = { rows: [], cursor: null, hasMore: false };

/** The rows of `query`, `first` at a time; a null query loads nothing. */
export function useRowPages(query: TicketQuery | null, first: number) {
  const client = useIndexApi();
  const { settle } = useView().list;
  const [pages, setPages] = useState<Pages>(NONE);
  const key = query ? JSON.stringify(query) : "";
  const latest = useRef({ key, loaded: 0, cursor: null as string | null });
  latest.current.key = key;
  latest.current.loaded = pages.rows.length;
  latest.current.cursor = pages.cursor;

  const load = useCallback(
    async (keepPages: boolean) => {
      if (!client || !query) return;
      const requested = key;
      try {
        const page = await client.listTickets({
          query,
          first: keepPages
            ? Math.min(MAX_PAGE, Math.max(first, latest.current.loaded))
            : first,
        });
        if (latest.current.key !== requested) return;
        setPages({
          rows: page.rows,
          cursor: page.endCursor ?? null,
          hasMore: page.hasMore,
        });
        settle(page.rows);
      } catch {
        // The rows on screen stay; the next change refetches.
      }
    },
    // `key` stands for `query`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key, first, settle],
  );

  useEffect(() => {
    setPages(NONE);
    void load(false);
  }, [load]);
  const refresh = useCallback(() => void load(true), [load]);
  useChangeFeed(query?.workspaceId, refresh);

  const loadMore = useCallback(async () => {
    if (!client || !query || !latest.current.cursor) return;
    const requested = key;
    const page = await client.listTickets({
      query,
      first,
      after: latest.current.cursor,
    });
    if (latest.current.key !== requested) return;
    setPages((current) => {
      const seen = new Set(current.rows.map((r) => r.id));
      return {
        rows: [...current.rows, ...page.rows.filter((r) => !seen.has(r.id))],
        cursor: page.endCursor ?? null,
        hasMore: page.hasMore,
      };
    });
    // `key` stands for `query`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, first]);

  return { rows: pages.rows, hasMore: pages.hasMore, loadMore };
}

/** How many tickets `query` matches, from its group headers; null until known. */
export function useMatchCount(query: TicketQuery | null) {
  const client = useIndexApi();
  const [count, setCount] = useState<number | null>(null);
  const key = query ? JSON.stringify(query) : "";
  const latest = useRef(key);
  latest.current = key;
  const load = useCallback(async () => {
    if (!client || !query) return;
    const requested = key;
    try {
      const groups = await client.ticketGroups({ query, firstPerGroup: 0 });
      if (latest.current === requested)
        setCount(groups.reduce((sum, g) => sum + g.count, 0));
    } catch {
      // The count on screen stays.
    }
    // `key` stands for `query`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);
  useEffect(() => {
    setCount(null);
    void load();
  }, [load]);
  const refresh = useCallback(() => void load(), [load]);
  useChangeFeed(query?.workspaceId, refresh);
  return count;
}
