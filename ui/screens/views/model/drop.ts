// What a drop on the board dispatches (06 "Drag and drop"): a reorder only in
// manual ordering, a group move in every ordering, and both fields' moves
// when the lane changes too, as one undo unit.
import type { TicketRow } from "../../../lib/index-client.js";
import { cellId, type LoadedGroup } from "./compose.js";
import type { ListDisplay } from "./display.js";
import {
  mergePlans,
  planGroupMove,
  planReorder,
  type EditPlan,
} from "./edits.js";
import { keysBetween } from "./sort-keys.js";
import type { WorkspaceData } from "./workspace.js";

export type DropTarget = {
  /** The cell id of the column, or of the lane-column cell. */
  cell: string;
  /** The card the drop lands above; none for the end of the cell. */
  before?: string;
};

/** Null when the drop changes nothing or isn't allowed (same column in a non-manual ordering). */
export function planBoardDrop(options: {
  moving: readonly TicketRow[];
  target: DropTarget;
  groups: readonly LoadedGroup[];
  display: Pick<ListDisplay, "group" | "subGroup" | "ordering">;
  workspaceScope: boolean;
  data: WorkspaceData;
}): EditPlan | null {
  const { moving, target, display } = options;
  const cell = options.groups.find(
    (g) => cellId(g.key, g.subKey) === target.cell,
  );
  const first = moving[0];
  if (!cell || !first) return null;
  const source = options.groups.find((g) =>
    g.rows.some((r) => r.id === first.id),
  );
  const sameColumn = source?.key === cell.key;
  const sameLane = (source?.subKey ?? null) === cell.subKey;
  const manual = display.ordering.field === "manual";
  if (sameColumn && sameLane && !manual) return null;

  let sortKeys: string[] | null = null;
  if (manual) {
    const movingIds = new Set(moving.map((r) => r.id));
    const rest = cell.rows.filter((r) => !movingIds.has(r.id));
    const at = target.before
      ? rest.findIndex((r) => r.id === target.before)
      : rest.length;
    const index = at === -1 ? rest.length : at;
    sortKeys = keysBetween(
      rest[index - 1]?.sortKey ?? null,
      rest[index]?.sortKey ?? null,
      moving.length,
    );
  }
  if (sameColumn && sameLane)
    return sortKeys ? planReorder(moving, sortKeys) : null;

  const plans: EditPlan[] = [];
  if (!sameColumn && source)
    plans.push(
      planGroupMove({
        rows: moving,
        field: display.group,
        from: source.key,
        to: cell.key,
        sortKeys,
        workspaceScope: options.workspaceScope,
        data: options.data,
      }),
    );
  else if (sortKeys) plans.push(planReorder(moving, sortKeys));
  if (!sameLane && source?.subKey && cell.subKey)
    plans.push(
      planGroupMove({
        rows: moving,
        field: display.subGroup,
        from: source.subKey,
        to: cell.subKey,
        sortKeys: null,
        workspaceScope: options.workspaceScope,
        data: options.data,
      }),
    );
  return mergePlans(plans);
}
