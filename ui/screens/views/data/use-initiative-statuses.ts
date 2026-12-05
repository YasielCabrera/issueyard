// The status of every initiative of the workspace, for the overlay matcher: a
// ticket row carries an initiative id, and `initiative is status:…` filters
// (06 "Live refresh") need that initiative's status.
import { useEffect, useState } from "react";
import { useInitiativesApi } from "../../initiatives/api.js";

const PAGE = 100;
export function useInitiativeStatuses(
  workspaceId: string,
  enabled: boolean,
): ReadonlyMap<string, string> | undefined {
  const api = useInitiativesApi();
  const [statuses, setStatuses] = useState<
    ReadonlyMap<string, string> | undefined
  >();
  useEffect(() => {
    if (!api || !enabled) return;
    let live = true;
    const load = async () => {
      const next = new Map<string, string>();
      let after: string | null = null;
      for (;;) {
        const page = await api.list({ workspaceId, first: PAGE, after });
        for (const row of page.rows) next.set(row.id, row.status);
        if (!page.hasMore || !page.endCursor) break;
        after = page.endCursor;
      }
      if (live) setStatuses(next);
    };
    const reload = () => void load().catch(() => undefined);
    reload();
    const stop = api.watch(workspaceId, reload);
    return () => {
      live = false;
      stop();
    };
  }, [api, workspaceId, enabled]);
  return enabled ? statuses : undefined;
}
