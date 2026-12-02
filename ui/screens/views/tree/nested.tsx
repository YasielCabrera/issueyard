// A parent's nested sub-tickets and a ticket's relation rows inside a card
// (06 "Board", "Sub-ticket rows").
import { ChevronDown, ChevronRight } from "lucide-react";
import type { TicketRow } from "../../../lib/index-api.js";
import { cn } from "../../../lib/utils.js";
import { t } from "../../../strings/index.js";
import { ticketKey } from "../model/workspace.js";
import { TicketStatusIcon } from "../ticket-bits.js";
import { useView } from "../view-context.js";
import type { RelationKind } from "../../../lib/index-api.js";
import { CHILDREN_SHOWN, relationFrom } from "./use-tree.js";

export function SubTicketBar(props: { row: TicketRow }) {
  const { childCount, childDoneCount } = props.row;
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <span
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={childCount}
        aria-valuenow={childDoneCount}
        aria-label={t("views.tree.progress", {
          done: childDoneCount,
          total: childCount,
        })}
        className="h-1 w-12 overflow-hidden rounded-full bg-muted"
      >
        <span
          className="block h-full bg-primary"
          style={{
            width: `${childCount ? (childDoneCount / childCount) * 100 : 0}%`,
          }}
        />
      </span>
      {t("views.tree.progress", { done: childDoneCount, total: childCount })}
    </span>
  );
}

/** The toggle that folds or opens a parent's nested list. */
export function NestToggle(props: { row: TicketRow; className?: string }) {
  const { tree } = useView();
  const open = tree.isOpen(props.row.id);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={t(open ? "views.tree.fold" : "views.tree.open", {
        key: props.row.key ?? "",
      })}
      onClick={(event) => {
        event.stopPropagation();
        tree.toggle(props.row.id);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "flex shrink-0 items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        props.className,
      )}
    >
      {open ? (
        <ChevronDown className="size-3.5" />
      ) : (
        <ChevronRight className="size-3.5" />
      )}
    </button>
  );
}

/** A card's list of children with a progress bar (06 "Board"). */
export function NestedChildren(props: { parent: TicketRow }) {
  const view = useView();
  const { parent } = props;
  if (!view.tree.nested || parent.childCount === 0) return null;
  const open = view.tree.isOpen(parent.id);
  const children = open ? view.tree.childrenOf(parent.id) : undefined;
  return (
    <div data-testid="nested-children" className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <NestToggle row={parent} />
        <SubTicketBar row={parent} />
      </div>
      {open && children && (
        <ul className="flex flex-col">
          {children.slice(0, CHILDREN_SHOWN).map((child) => (
            <li key={child.id}>
              <ChildLine row={child} />
            </li>
          ))}
        </ul>
      )}
      {open && parent.childCount > CHILDREN_SHOWN && (
        <button
          type="button"
          className="self-start text-xs text-muted-foreground hover:text-foreground"
          onClick={(event) => {
            event.stopPropagation();
            view.openTicket(parent);
          }}
        >
          {t("views.tree.showAll", { count: parent.childCount })}
        </button>
      )}
    </div>
  );
}

function ChildLine(props: { row: TicketRow }) {
  const view = useView();
  const { row } = props;
  return (
    <button
      type="button"
      data-testid="nested-child"
      data-ticket={row.key ?? row.id}
      onClick={(event) => {
        event.stopPropagation();
        view.openTicket(row);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className="flex w-full min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 text-start text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <TicketStatusIcon row={row} data={view.data} />
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {ticketKey(row, view.data)}
      </span>
      <span className="truncate">{row.title}</span>
    </button>
  );
}

/** A ticket's relations as small rows; the board shows blocking and duplicates. */
export function RelationLines(props: {
  row: TicketRow;
  kinds: readonly RelationKind[];
}) {
  const view = useView();
  const relations = view.tree
    .relationsOf(props.row.id)
    .filter((r) => props.kinds.includes(r.kind));
  if (relations.length === 0) return null;
  return (
    <ul data-testid="relation-rows" className="flex flex-col gap-0.5">
      {relations.map((relation) => {
        const { label, other } = relationFrom(relation, props.row.id);
        return (
          <li
            key={relation.id}
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
          >
            <span className="shrink-0">{t(`views.relation.${label}`)}</span>
            <span className="shrink-0 tabular-nums text-foreground">
              {other.key ?? ""}
            </span>
            <span className="truncate">{other.title}</span>
          </li>
        );
      })}
    </ul>
  );
}
