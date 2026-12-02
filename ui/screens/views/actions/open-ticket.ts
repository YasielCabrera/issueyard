// The ticket open in the panel (`?ticket=`, 06 "Ticket open mode") as an
// index row: from the loaded list, else resolved through the index.
import { useEffect, useState } from "react";
import type { TicketRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";

export function useOpenTicketRow(
  ref: string | undefined,
  rowsById: ReadonlyMap<string, TicketRow>,
  workspaceId: string,
): TicketRow | null {
  const index = useIndexApi();
  const loaded = ref
    ? ([...rowsById.values()].find(
        (r) => r.id === ref || r.key?.toLowerCase() === ref.toLowerCase(),
      ) ?? null)
    : null;
  const [fetched, setFetched] = useState<{ ref: string; row: TicketRow }>();
  useEffect(() => {
    if (!ref || loaded || !index) return;
    let live = true;
    void (async () => {
      const found = await index
        .resolveRef({ workspaceId, ref })
        .catch(() => null);
      if (!found?.ticketId) return;
      const [row] = await index
        .ticketsByIds({ workspaceId, ids: [found.ticketId] })
        .catch(() => []);
      if (live && row) setFetched({ ref, row });
    })();
    return () => {
      live = false;
    };
  }, [ref, loaded, index, workspaceId]);
  return loaded ?? (fetched && fetched.ref === ref ? fetched.row : null);
}
