// Runs edit plans through the browser reactor (06 "Selection and bulk edit"):
// one job per ticket, 25 tickets at a time, each ticket's actions in order.
// The local reactor applies them at once; the list overlays the rows until
// the index catches up.
import { useReactorClient } from "@powerhousedao/reactor-browser";
import type { Action } from "document-model";
import { useCallback } from "react";
import type { TicketEdit } from "../model/edits.js";

export type DispatchResult = {
  done: TicketEdit[];
  failed: { edit: TicketEdit; reason: string }[];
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
  edits: readonly TicketEdit[],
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
            edit.ticketId,
            "main",
            actions,
          );
          await handle.written;
          result.done.push(edit);
        } catch (error) {
          result.failed.push({
            edit,
            reason: error instanceof Error ? error.message : String(error),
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
      edits: readonly TicketEdit[],
      which: "actions" | "undo" = "actions",
      onProgress?: (done: number) => void,
    ) => {
      if (!client)
        return Promise.resolve<DispatchResult>({
          done: [],
          failed: edits.map((edit) => ({ edit, reason: "offline" })),
        });
      return runEdits(client, edits, which, onProgress);
    },
    [client],
  );
}
