// The descendants of a set of tickets through `ticketChildren`, level by
// level, for moving whole subtrees (05 "Move to another project").
import type { IndexApi, TicketRow } from "../../../lib/index-api.js";

const MAX_DEPTH = 8;
const PARENTS_PER_CALL = 100;

export async function loadDescendants(
  reads: IndexApi,
  workspaceId: string,
  roots: readonly TicketRow[],
): Promise<TicketRow[]> {
  const found = new Map<string, TicketRow>();
  const seen = new Set(roots.map((r) => r.id));
  let level = roots.filter((r) => r.childCount > 0).map((r) => r.id);
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth++) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += PARENTS_PER_CALL) {
      const children = await reads.ticketChildren({
        workspaceId,
        parentIds: level.slice(i, i + PARENTS_PER_CALL),
        includeArchived: true,
      });
      for (const child of children) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        found.set(child.id, child);
        if (child.childCount > 0) next.push(child.id);
      }
    }
    level = next;
  }
  return [...found.values()];
}
