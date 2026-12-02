// What the command palette's Ticket actions act on (06 "Command palette"):
// the open view publishes its selection, or the ticket open in its panel.
import { useSyncExternalStore } from "react";
import type { TicketRow } from "../../../lib/index-client.js";
import type { BulkChange } from "../model/edits.js";
import type { Scope } from "../model/groups.js";
import type { WorkspaceData } from "../model/workspace.js";

export type ActionTarget = {
  rows: TicketRow[];
  data: WorkspaceData;
  scope: Scope;
  bulk(rows: readonly TicketRow[], change: BulkChange): Promise<void>;
  dialog(kind: "move" | "delete", rows: TicketRow[]): void;
};

let current: ActionTarget | null = null;
const listeners = new Set<() => void>();

export function publishActionTarget(target: ActionTarget | null) {
  if (current === target) return;
  current = target;
  for (const listener of listeners) listener();
}

export function useActionTarget(): ActionTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
  );
}
