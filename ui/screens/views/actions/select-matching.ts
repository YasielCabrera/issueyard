// "Select all N matching" (06 "Selection and bulk edit"): the ids of every
// ticket the view's query matches through `listTicketIds` (at most 5,000),
// and the rows the list hasn't loaded through `ticketsByIds`, so bulk
// changes can act on them.
import { useCallback, useState } from "react";
import { type TicketQuery, type TicketRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import type { LoadedGroup } from "../model/compose.js";

export const MATCHING_LIMIT = 5000;
const IDS_PER_CALL = 500;

/**
 * How many tickets the view matches, from its group counts. Null when a
 * ticket can count in several groups (several assignees), so the sum
 * overstates it.
 */
export function matchingCount(
  groups: readonly LoadedGroup[],
  query: TicketQuery | null,
): number | null {
  if (!query || query.group === "ASSIGNEE" || query.subGroup === "ASSIGNEE")
    return null;
  return groups.reduce((sum, g) => sum + g.count, 0);
}

export function useMatchingRows(
  query: TicketQuery | null,
  rowsById: ReadonlyMap<string, TicketRow>,
) {
  const index = useIndexApi();
  const [extra, setExtra] = useState<ReadonlyMap<string, TicketRow>>(new Map());
  const [busy, setBusy] = useState(false);

  const rowOf = useCallback(
    (id: string) => rowsById.get(id) ?? extra.get(id),
    [rowsById, extra],
  );

  /** Every matching id, in list order, with the rows not loaded yet. */
  const loadAll = useCallback(async (): Promise<string[]> => {
    if (!index || !query) return [];
    setBusy(true);
    try {
      const ids = await index.listTicketIds({
        query,
        limit: MATCHING_LIMIT,
      });
      const missing = ids.filter((id) => !rowsById.has(id));
      const fetched = new Map<string, TicketRow>();
      for (let i = 0; i < missing.length; i += IDS_PER_CALL)
        for (const row of await index.ticketsByIds({
          workspaceId: query.workspaceId,
          ids: missing.slice(i, i + IDS_PER_CALL),
        }))
          fetched.set(row.id, row);
      setExtra(fetched);
      return ids.filter((id) => rowsById.has(id) || fetched.has(id));
    } finally {
      setBusy(false);
    }
  }, [index, query, rowsById]);

  const forget = useCallback(() => setExtra(new Map()), []);

  return { rowOf, loadAll, forget, busy, extra };
}
