// Every initiative of the workspace by id: its name for group headers and the
// filter menu, and its status for the overlay matcher, since an issue row
// carries only an initiative id and `initiative is status:…` filters
// (06 "Live refresh") need that initiative's status.
import { useEffect, useState } from "react";
import { useInitiativesApi } from "../../initiatives/api.js";
import type { InitiativeInfo } from "../model/workspace.js";

const PAGE = 100;
export function useInitiatives(
  workspaceId: string,
  enabled: boolean,
): ReadonlyMap<string, InitiativeInfo> | undefined {
  const api = useInitiativesApi();
  const [initiatives, setInitiatives] = useState<
    ReadonlyMap<string, InitiativeInfo> | undefined
  >();
  useEffect(() => {
    if (!api || !enabled) return;
    let live = true;
    const load = async () => {
      const next = new Map<string, InitiativeInfo>();
      let after: string | null = null;
      for (;;) {
        const page = await api.list({ workspaceId, first: PAGE, after });
        for (const row of page.rows)
          next.set(row.id, { title: row.title, status: row.status });
        if (!page.hasMore || !page.endCursor) break;
        after = page.endCursor;
      }
      if (live) setInitiatives(next);
    };
    const reload = () => void load().catch(() => undefined);
    reload();
    const stop = api.watch(workspaceId, reload);
    return () => {
      live = false;
      stop();
    };
  }, [api, workspaceId, enabled]);
  return enabled ? initiatives : undefined;
}
