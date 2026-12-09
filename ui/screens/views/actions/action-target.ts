// What the command palette's Issue actions act on (06 "Command palette"):
// the open view publishes its selection, or the issue open in its panel.
import { useSyncExternalStore } from "react";
import type { IssueRow } from "../../../lib/index-api.js";
import type { BulkChange } from "../model/edits.js";
import type { Scope } from "../model/groups.js";
import type { ViewsWorkspace } from "../model/workspace.js";

export type ActionTarget = {
  rows: IssueRow[];
  data: ViewsWorkspace;
  scope: Scope;
  bulk(rows: readonly IssueRow[], change: BulkChange): Promise<void>;
  dialog(kind: "move" | "delete", rows: IssueRow[]): void;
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
