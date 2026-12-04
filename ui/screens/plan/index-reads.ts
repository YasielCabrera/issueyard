import { useEffect, useRef, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";

const COALESCE_MS = 250;

/**
 * A plan read from the index subgraph (18 `planRevisions`, `planActivity`),
 * loaded again when `key` changes or the index reports a plan change. It
 * keeps the last data it loaded while the Switchboard can't be reached (18
 * "Offline": side data shows the last data it loaded).
 */
export function usePlanRead<T>(
  api: IndexApi | undefined,
  workspaceId: string,
  key: string,
  load: (api: IndexApi) => Promise<T>,
): T | undefined {
  const [data, setData] = useState<T>();
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!api) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () =>
      void loader.current(api).then(
        (value) => live && setData(value),
        () => undefined,
      );
    refresh();
    const stop = api.watchChanges({ workspaceId }, (batch) => {
      if (!batch.reset && !batch.changes.some((c) => c.kind === "PLAN")) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, COALESCE_MS);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
    };
  }, [api, workspaceId, key]);
  return data;
}
