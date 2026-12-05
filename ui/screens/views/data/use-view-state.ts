// A view's effective state: the saved (or fixed) base with the browser's
// overlay, kept in IndexedDB by view id (06 "Saved views").
import { useReactorClient } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ViewV1 } from "../../../../document-models/index.js";
import { readLocal, writeLocal } from "../../../lib/local-store.js";
import { tabScopeKey } from "./saved-views.js";
import type { Display, Layout } from "../model/display.js";
import type { FilterSet } from "../model/filters.js";
import {
  changeOverlay,
  changedUnderOverlay,
  effectiveView,
  type Overlay,
  type SavedView,
  type ViewBase,
} from "../model/view-state.js";

const storageKey = (id: string) => `view-overlay:${id}`;

/**
 * The overlay id of a scope's fixed All tab, the one `ViewScreen` keys the
 * overlay by: a workspace's tab, or a project's (`projectId` given).
 */
export const fixedOverlayId = (scope: {
  workspaceId: string;
  projectId?: string;
}) =>
  `fixed:${scope.workspaceId}:${tabScopeKey(
    scope.projectId
      ? { kind: "project", projectId: scope.projectId }
      : { kind: "workspace" },
  )}:all`;

/** Writes an overlay under `overlayId` before its view opens (a dashboard's Open as view). */
export function seedViewOverlay(
  overlayId: string,
  overlay: Overlay,
): Promise<void> {
  return writeLocal(storageKey(overlayId), overlay);
}

/** The overlay stored under `overlayId`, if any. */
export const readViewOverlay = (overlayId: string) =>
  readLocal<Overlay>(storageKey(overlayId));

export function useViewState(
  overlayId: string,
  base: ViewBase,
  saved: SavedView | undefined,
) {
  const [overlay, setOverlay] = useState<Overlay | undefined>();
  const [loadedFor, setLoadedFor] = useState<string>();
  const client = useReactorClient();

  useEffect(() => {
    let live = true;
    void readViewOverlay(overlayId).then((stored) => {
      if (!live) return;
      setOverlay(stored);
      setLoadedFor(overlayId);
    });
    return () => {
      live = false;
    };
  }, [overlayId]);

  const store = useCallback(
    (next: Overlay | undefined) => {
      setOverlay(next);
      void writeLocal(storageKey(overlayId), next);
    },
    [overlayId],
  );

  const effective = useMemo(
    () => effectiveView(base, overlay),
    [base, overlay],
  );

  const change = useCallback(
    (patch: { filters?: FilterSet; display?: Display; layout?: Layout }) =>
      store(changeOverlay(base, overlay, patch)),
    [base, overlay, store],
  );

  const discard = useCallback(() => store(undefined), [store]);

  /** Writes the overlay into the view document (06: Save). */
  const save = useCallback(async () => {
    if (!saved || !overlay || !client) return;
    const at = new Date().toISOString();
    const actions = [];
    if (overlay.layout)
      actions.push(
        ViewV1.actions.setViewLayout({
          layout: overlay.layout.toUpperCase() as "BOARD",
          at,
        }),
      );
    if (overlay.filters)
      actions.push(
        ViewV1.actions.setViewFilters({
          filters: JSON.stringify(effective.filters),
          at,
        }),
      );
    if (overlay.display)
      actions.push(
        ViewV1.actions.setViewDisplay({
          display: JSON.stringify(effective.display),
          at,
        }),
      );
    const handle = await client.write.execute(saved.id, "main", actions);
    await handle.written;
    store(undefined);
  }, [saved, overlay, client, effective, store]);

  return {
    ready: loadedFor === overlayId,
    effective,
    overlay,
    change,
    discard,
    save,
    /** Someone else saved this view while the overlay was open. */
    remoteChange: changedUnderOverlay(base, overlay),
  };
}
