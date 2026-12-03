// 05 "Undo": a gesture's operations on one ticket can be undone only while
// they are a contiguous run of the user's own operations and still the
// newest in the document. The check looks the operations up by action id,
// because a merge can change their indexes (06 "Live refresh").

export type OperationLike = {
  index: number;
  action: {
    id: string;
    context?: { signer?: { user?: { address?: string } } };
  };
  error?: string | null;
};

export type UnitState =
  | { kind: "newest" }
  /** Someone changed the ticket after the unit; `by` is their address. */
  | { kind: "changed"; by: string | null }
  /** The unit's operations aren't all applied in the document. */
  | { kind: "missing" };

export function unitState(
  operations: readonly OperationLike[],
  actionIds: readonly string[],
): UnitState {
  if (actionIds.length === 0) return { kind: "missing" };
  const ordered = [...operations].sort((a, b) => a.index - b.index);
  const at = actionIds.map((id) =>
    ordered.findIndex((o) => o.action.id === id),
  );
  if (at.some((i) => i === -1 || ordered[i].error)) return { kind: "missing" };
  const start = at[0];
  const contiguous = at.every((i, n) => i === start + n);
  const end = at[at.length - 1];
  if (contiguous && end === ordered.length - 1) return { kind: "newest" };
  const after = ordered
    .slice(Math.min(...at) + 1)
    .find((o) => !actionIds.includes(o.action.id));
  return {
    kind: "changed",
    by: after?.action.context?.signer?.user?.address?.toLowerCase() ?? null,
  };
}
