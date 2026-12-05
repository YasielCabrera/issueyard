// What every part of an open view reads: the workspace, scope, effective
// display, the loaded list, the selection and the actions on tickets.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TicketRow } from "../../lib/index-api.js";
import type { TicketList } from "./data/use-ticket-list.js";
import type { Display, Layout, ListLayout } from "./model/display.js";
import type { FilterSet, MatchContext } from "./model/filters.js";
import type { BulkChange, EditPlan } from "./model/edits.js";
import type { Scope } from "./model/groups.js";
import type { LoadedGroup } from "./model/compose.js";
import type { ViewsWorkspace } from "./model/workspace.js";
import type { Tree } from "./tree/use-tree.js";

export type ViewApi = {
  data: ViewsWorkspace;
  scope: Scope;
  /** The board or table machinery's layout; a dated layout runs the board's. */
  layout: ListLayout;
  /** The layout on screen, which the Display panel edits. */
  activeLayout: Layout;
  /** What the client matcher reads besides a row, for overlay rows. */
  match: MatchContext;
  display: Display;
  setDisplay(display: Display): void;
  list: TicketList;
  groups: LoadedGroup[];
  /** Rows in view order, for range selection and arrow keys. */
  order: TicketRow[];
  selection: Selection;
  myTickets: boolean;
  canEdit: boolean;
  openTicket(row: TicketRow, mode?: "default" | "page" | "tab"): void;
  /** The page's fixed set, then the view's effective set. */
  filterSets: readonly FilterSet[];
  /** Runs a plan with overlays, a result toast and one Undo. */
  apply(plan: EditPlan): Promise<void>;
  bulk(rows: readonly TicketRow[], change: BulkChange): Promise<void>;
  /** A selected ticket's row: loaded, or fetched by "Select all matching". */
  rowOf(id: string): TicketRow | undefined;
  /** "Select all N matching"; `count` is null when it isn't known. */
  matching: { count: number | null; busy: boolean; selectAll: () => void };
  /** The view's search text, debounced; titles mark its words. */
  search: string;
  /** Nested sub-tickets and relation rows of the shown rows. */
  tree: Tree;
  /** Opens the Move to project or Delete dialog for `rows`. */
  ticketDialog(kind: "move" | "delete", rows: TicketRow[]): void;
  /** `groupKey` is a group's key, or `<dateField>:<day>` from a calendar day. */
  newTicketIn(groupKey: string): void;
  /** The project a new ticket goes to when neither the scope nor a group names one. */
  newTicketProject?: string;
};

const Context = createContext<ViewApi | null>(null);
export const ViewProvider = Context.Provider;

export function useView(): ViewApi {
  const api = useContext(Context);
  if (!api) throw new Error("useView needs a ViewProvider");
  return api;
}

export type Selection = {
  ids: ReadonlySet<string>;
  focused: string | null;
  setFocused: (id: string | null) => void;
  /** ⌘/Ctrl-click toggles, Shift-click selects the range in view order. */
  click: (
    row: TicketRow,
    event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  ) => boolean;
  set: (ids: Iterable<string>) => void;
  toggle: (id: string) => void;
  clear: () => void;
};

export function useSelection(order: readonly TicketRow[]): Selection {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const orderRef = useRef(order);
  useLayoutEffect(() => {
    orderRef.current = order;
  });

  const click = useCallback(
    (
      row: TicketRow,
      event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
    ) => {
      if (event.shiftKey && anchor.current) {
        const rows = orderRef.current;
        const from = rows.findIndex((r) => r.id === anchor.current);
        const to = rows.findIndex((r) => r.id === row.id);
        if (from !== -1 && to !== -1) {
          const [a, b] = from < to ? [from, to] : [to, from];
          setIds(new Set(rows.slice(a, b + 1).map((r) => r.id)));
          return true;
        }
      }
      if (event.metaKey || event.ctrlKey) {
        anchor.current = row.id;
        setIds((current) => {
          const next = new Set(current);
          if (next.has(row.id)) next.delete(row.id);
          else next.add(row.id);
          return next;
        });
        return true;
      }
      return false;
    },
    [],
  );

  return useMemo(
    () => ({
      ids,
      focused,
      setFocused,
      click,
      set: (next: Iterable<string>) => setIds(new Set(next)),
      toggle: (id: string) => {
        anchor.current = id;
        setIds((current) => {
          const next = new Set(current);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      },
      clear: () => setIds(new Set()),
    }),
    [ids, focused, click],
  );
}
