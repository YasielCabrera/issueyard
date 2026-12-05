import { useEffect } from "react";
import { useIndexApi } from "../../lib/use-index-api.js";

const COALESCE_MS = 150;

/**
 * Calls `onChange` when the index reports a cycle or ticket change (06 "Live
 * refresh"), so a screen reads the index again once it has caught up with a
 * write, the user's own included.
 */
export function useCycleChanges(
  workspaceId: string | undefined,
  onChange: () => void,
) {
  const client = useIndexApi();
  useEffect(() => {
    if (!client || !workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.watchChanges({ workspaceId }, (batch) => {
      if (
        !batch.reset &&
        !batch.changes.some((c) => c.kind === "CYCLE" || c.kind === "TICKET")
      )
        return;
      clearTimeout(timer);
      timer = setTimeout(onChange, COALESCE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [client, workspaceId, onChange]);
}
