// A view's saved state and its local overlay (06 "Saved views"): the overlay
// lives in the browser, replaces the saved filter set as a whole, lays
// display keys over the saved ones, and is dropped when it equals the base.
import type { PHDocument } from "document-model";
import {
  applyDisplayPatch,
  defaultDisplay,
  displayPatch,
  readDisplay,
  type Display,
  type Layout,
} from "./display.js";
import {
  EMPTY_FILTER_SET,
  readFilters,
  sameFilters,
  type FilterSet,
} from "./filters.js";

export type ViewBase = {
  layout: Layout;
  filters: FilterSet;
  /** Stored conditions that couldn't be read. */
  dropped: number;
  display: Display;
};

export type Overlay = {
  filters?: FilterSet;
  display?: Record<string, unknown>;
  layout?: Layout;
  /** The saved state the overlay started from, to notice someone else's save. */
  baseStamp?: string;
};

export type EffectiveView = ViewBase & { dirty: boolean };

export type SavedView = {
  id: string;
  name: string;
  icon: string | null;
  scope: { kind: "WORKSPACE" | "PROJECT"; projectId: string | null };
  private: boolean;
  ownerAddress: string | null;
  position: number;
  base: ViewBase;
  /** Who wrote the last change, for "Alice changed this view". */
  lastSigner: string | null;
};

type ViewGlobal = {
  name: string;
  icon?: string | null;
  scope: { kind: "WORKSPACE" | "PROJECT"; projectId?: string | null };
  layout: "BOARD" | "TABLE" | "TIMELINE" | "CALENDAR";
  filters: string;
  display: string;
  private: boolean;
  ownerAddress?: string | null;
  position: number;
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** A saved view from its document, or undefined before INIT_VIEW. */
export function savedViewOf(doc: PHDocument): SavedView | undefined {
  const state = (doc.state as unknown as { global?: ViewGlobal }).global;
  if (!state || !state.name) return undefined;
  const { set, dropped } = readFilters(state.filters);
  const operations = (doc.operations as { global?: unknown[] } | undefined)
    ?.global;
  const last = operations?.at(-1) as
    | { action?: { context?: { signer?: { user?: { address?: string } } } } }
    | undefined;
  return {
    id: doc.header.id,
    name: state.name,
    icon: state.icon ?? null,
    scope: { kind: state.scope.kind, projectId: state.scope.projectId ?? null },
    private: state.private,
    ownerAddress: state.ownerAddress?.toLowerCase() ?? null,
    position: state.position,
    base: {
      layout: state.layout.toLowerCase() as Layout,
      filters: set,
      dropped,
      display: readDisplay(parseJson(state.display)),
    },
    lastSigner:
      last?.action?.context?.signer?.user?.address?.toLowerCase() ?? null,
  };
}

export const stampOf = (base: ViewBase) =>
  JSON.stringify([base.layout, base.filters, base.display]);

/** Fixed tabs' saved state: their default layout and display (06 "Where tickets are listed"). */
export function fixedBase(kind: "board" | "myTickets"): ViewBase {
  const display = defaultDisplay();
  if (kind === "myTickets")
    return {
      layout: "table",
      filters: EMPTY_FILTER_SET,
      dropped: 0,
      display: {
        ...display,
        table: {
          ...display.table,
          ordering: { field: "updated", direction: "desc" },
        },
      },
    };
  return { layout: "board", filters: EMPTY_FILTER_SET, dropped: 0, display };
}

export function effectiveView(
  base: ViewBase,
  overlay: Overlay | undefined,
): EffectiveView {
  if (!overlay) return { ...base, dirty: false };
  return {
    layout: overlay.layout ?? base.layout,
    filters: overlay.filters ?? base.filters,
    dropped: overlay.filters ? 0 : base.dropped,
    display: overlay.display
      ? applyDisplayPatch(base.display, overlay.display)
      : base.display,
    dirty: true,
  };
}

/** The overlay with its parts that equal the base removed; undefined when nothing is left. */
export function normalizeOverlay(
  base: ViewBase,
  overlay: Overlay,
): Overlay | undefined {
  const next: Overlay = { baseStamp: overlay.baseStamp ?? stampOf(base) };
  if (overlay.layout && overlay.layout !== base.layout)
    next.layout = overlay.layout;
  if (overlay.filters && !sameFilters(overlay.filters, base.filters))
    next.filters = overlay.filters;
  if (overlay.display) {
    const patch = displayPatch(
      base.display,
      applyDisplayPatch(base.display, overlay.display),
    );
    if (Object.keys(patch).length) next.display = patch;
  }
  return next.layout || next.filters || next.display ? next : undefined;
}

/** A change to the effective view, as the next overlay. */
export function changeOverlay(
  base: ViewBase,
  overlay: Overlay | undefined,
  change: { filters?: FilterSet; display?: Display; layout?: Layout },
): Overlay | undefined {
  const current = effectiveView(base, overlay);
  return normalizeOverlay(base, {
    baseStamp: overlay?.baseStamp ?? stampOf(base),
    layout: change.layout ?? overlay?.layout,
    filters: change.filters ?? overlay?.filters,
    display: change.display
      ? displayPatch(base.display, change.display)
      : overlay?.display
        ? displayPatch(base.display, current.display)
        : undefined,
  });
}

/** Someone else saved the view since the overlay started (06 "Remote edits"). */
export const changedUnderOverlay = (
  base: ViewBase,
  overlay: Overlay | undefined,
) => !!overlay?.baseStamp && overlay.baseStamp !== stampOf(base);
