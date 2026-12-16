// Runs edit plans through the browser reactor (06 "Selection and bulk edit"):
// one job per issue, 25 issues at a time, each issue's actions in order.
// The local reactor applies them at once; the list overlays the rows until
// the index catches up.
import { useReactorClient } from "../../../lib/reactor.js";
import type { Action } from "document-model";
import { useCallback } from "react";
import { IndexApiError } from "../../../lib/index-api.js";
import type { IssueEdit } from "../model/edits.js";

export type DispatchResult = {
  done: IssueEdit[];
  failed: { edit: IssueEdit; error: unknown }[];
};

const BATCH = 25;

type Writer = {
  write: {
    execute(
      id: string,
      branch: string,
      actions: Action[],
    ): Promise<{ written: Promise<unknown> }>;
  };
};

export async function runEdits(
  client: Writer,
  edits: readonly IssueEdit[],
  which: "actions" | "undo",
  onProgress?: (done: number) => void,
): Promise<DispatchResult> {
  const result: DispatchResult = { done: [], failed: [] };
  for (let start = 0; start < edits.length; start += BATCH) {
    const batch = edits.slice(start, start + BATCH);
    await Promise.all(
      batch.map(async (edit) => {
        const actions = which === "actions" ? edit.actions : edit.undo;
        if (actions.length === 0) return;
        try {
          const handle = await client.write.execute(
            edit.issueId,
            "main",
            actions,
          );
          await handle.written;
          result.done.push(edit);
        } catch (error) {
          result.failed.push({
            edit,
            error,
          });
        }
      }),
    );
    onProgress?.(Math.min(start + BATCH, edits.length));
  }
  return result;
}

export function useRunEdits() {
  const client = useReactorClient();
  return useCallback(
    (
      edits: readonly IssueEdit[],
      which: "actions" | "undo" = "actions",
      onProgress?: (done: number) => void,
    ) => {
      if (!client)
        return Promise.resolve<DispatchResult>({
          done: [],
          failed: edits.map((edit) => ({
            edit,
            error: new IndexApiError("NETWORK", "No reactor client."),
          })),
        });
      return runEdits(client, edits, which, onProgress);
    },
    [client],
  );
}
