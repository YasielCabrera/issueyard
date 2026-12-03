// Nested sub-tickets and relation rows of the rows a view shows (06 "Sub-
// ticket rows"): children through `ticketChildren` for the visible parents
// whose list is open, relations through `ticketRelations` for visible rows.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { TicketRow } from "../../../lib/index-api.js";
import type { ListDisplay } from "../model/display.js";
import type { RelationRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";

const PARENTS_PER_CALL = 100;
const IDS_PER_CALL = 500;
/** 06: the first 100 children show; "Show all N" opens the parent. */
export const CHILDREN_SHOWN = 100;

export type Tree = {
  nested: boolean;
  showRelations: boolean;
  /** Whether a parent's nested list is open. */
  isOpen(id: string): boolean;
  toggle(id: string): void;
  /** Loaded children of an open parent, by sortKey; undefined while loading. */
  childrenOf(id: string): TicketRow[] | undefined;
  relationsOf(id: string): RelationRow[];
};

async function chunked<T>(
  ids: readonly string[],
  size: number,
  load: (chunk: string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size)
    out.push(...(await load(ids.slice(i, i + size))));
  return out;
}

export function useTree(options: {
  rows: readonly TicketRow[];
  display: Pick<ListDisplay, "subTickets" | "showRelations">;
  showArchived: boolean;
  workspaceId: string;
}): Tree {
  const reads = useIndexApi();
  const { nested, collapsed } = options.display.subTickets;
  const showRelations = options.display.showRelations;
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const isOpen = useCallback(
    (id: string) => collapsed === toggled.has(id),
    [collapsed, toggled],
  );

  // Keys that change when a parent's children or a row's relations may have.
  const parentsKey = nested
    ? options.rows
        .filter((r) => r.childCount > 0 && isOpen(r.id))
        .map((r) => `${r.id}:${r.childCount}:${r.childDoneCount}`)
        .join(",")
    : "";
  const relationsKey = showRelations
    ? options.rows
        .filter((r) => r.relationCount > 0)
        .map((r) => `${r.id}:${r.relationCount}`)
        .join(",")
    : "";

  const [children, setChildren] = useState<{
    key: string;
    byParent: Map<string, TicketRow[]>;
  }>();
  const [relations, setRelations] = useState<{
    key: string;
    rows: RelationRow[];
  }>();
  const { workspaceId, showArchived } = options;

  useEffect(() => {
    if (!reads || !parentsKey) return;
    let live = true;
    const ids = parentsKey.split(",").map((part) => part.split(":")[0]);
    void chunked(ids, PARENTS_PER_CALL, (chunk) =>
      reads.ticketChildren({
        workspaceId,
        parentIds: chunk,
        includeArchived: showArchived,
      }),
    )
      .catch(() => [])
      .then((rows) => {
        if (!live) return;
        const byParent = new Map<string, TicketRow[]>();
        for (const row of rows) {
          if (!row.parentId) continue;
          byParent.set(row.parentId, [
            ...(byParent.get(row.parentId) ?? []),
            row,
          ]);
        }
        setChildren({ key: parentsKey, byParent });
      });
    return () => {
      live = false;
    };
  }, [reads, parentsKey, workspaceId, showArchived]);

  useEffect(() => {
    if (!reads || !relationsKey) return;
    let live = true;
    const ids = relationsKey.split(",").map((part) => part.split(":")[0]);
    void chunked(ids, IDS_PER_CALL, (chunk) =>
      reads.ticketRelations({ workspaceId, ticketIds: chunk }),
    )
      .catch(() => [])
      .then((rows) => live && setRelations({ key: relationsKey, rows }));
    return () => {
      live = false;
    };
  }, [reads, relationsKey, workspaceId]);

  const byTicket = useMemo(() => {
    const map = new Map<string, RelationRow[]>();
    for (const relation of relations?.rows ?? [])
      for (const id of [relation.source.id, relation.target.id])
        map.set(id, [...(map.get(id) ?? []), relation]);
    return map;
  }, [relations]);

  return {
    nested,
    showRelations,
    isOpen,
    toggle: (id) =>
      setToggled((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    childrenOf: (id) =>
      children?.byParent.get(id) ??
      (children?.key === parentsKey ? [] : undefined),
    relationsOf: (id) => (showRelations ? (byTicket.get(id) ?? []) : []),
  };
}

export type RelationLabel =
  | "blocks"
  | "blockedBy"
  | "duplicateOf"
  | "duplicatedBy"
  | "relatedTo";

/** How a relation reads from one of its tickets (05 "Relations"). */
export function relationFrom(
  relation: RelationRow,
  ticketId: string,
): { label: RelationLabel; other: RelationRow["source"] } {
  const outgoing = relation.source.id === ticketId;
  const other = outgoing ? relation.target : relation.source;
  switch (relation.kind) {
    case "BLOCKS":
      return { label: outgoing ? "blocks" : "blockedBy", other };
    case "DUPLICATES":
      return { label: outgoing ? "duplicateOf" : "duplicatedBy", other };
    case "RELATES":
      return { label: "relatedTo", other };
  }
}
