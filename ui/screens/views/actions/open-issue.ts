// The issue open in the panel (`?issue=`, 06 "Issue open mode") as an
// index row: from the loaded list, else resolved through the index.
import { useEffect, useState } from "react";
import type { IssueRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";

export function useOpenIssueRow(
  ref: string | undefined,
  rowsById: ReadonlyMap<string, IssueRow>,
  workspaceId: string,
): IssueRow | null {
  const index = useIndexApi();
  const loaded = ref
    ? ([...rowsById.values()].find(
        (r) => r.id === ref || r.key?.toLowerCase() === ref.toLowerCase(),
      ) ?? null)
    : null;
  const [fetched, setFetched] = useState<{ ref: string; row: IssueRow }>();
  useEffect(() => {
    if (!ref || loaded || !index) return;
    let live = true;
    void (async () => {
      const found = await index
        .resolveRef({ workspaceId, ref })
        .catch(() => null);
      if (!found?.issueId) return;
      const [row] = await index
        .issuesByIds({ workspaceId, ids: [found.issueId] })
        .catch(() => []);
      if (live && row) setFetched({ ref, row });
    })();
    return () => {
      live = false;
    };
  }, [ref, loaded, index, workspaceId]);
  return loaded ?? (fetched && fetched.ref === ref ? fetched.row : null);
}
