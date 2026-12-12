import { useEffect, useState } from "react";

/**
 * Where an update of the desktop app stands, as the shell's updater reports
 * it (hosts/desktop/shell/src/update.rs, `View`).
 */
export type UpdateView = {
  /** False in an app without a release feed: nothing to show. */
  enabled: boolean;
  product: string;
  current: string;
} & (
  | { state: "idle" }
  | { state: "available"; version: string; notes: string | null }
  | {
      state: "downloading";
      version: string;
      received: number;
      total: number | null;
    }
  | { state: "installing"; version: string }
  | { state: "failed"; version: string; error: string }
);

/** The shell's update bridge, `window.phDesktop.update` (update-notice.js). */
export type DesktopUpdates = {
  state: () => Promise<UpdateView>;
  /** Asks the feed now; rejects when it can't be reached. */
  check: () => Promise<UpdateView>;
  /** Downloads, installs and restarts; progress arrives through `subscribe`. */
  install: () => Promise<void>;
  subscribe: (listener: (view: UpdateView) => void) => () => void;
  /** The page draws the notice; the shell's own goes away. */
  takeOver: () => void;
};

/** The update bridge, or undefined outside the desktop app. */
export function desktopUpdates(
  scope: {
    phDesktop?: { update?: Partial<DesktopUpdates> };
  } = globalThis as never,
): DesktopUpdates | undefined {
  const bridge = scope.phDesktop?.update;
  if (
    typeof bridge?.state !== "function" ||
    typeof bridge.subscribe !== "function"
  )
    return undefined;
  return bridge as DesktopUpdates;
}

/** The update's state, kept current; undefined until the shell answers. */
export function useDesktopUpdate(
  updates: DesktopUpdates | undefined,
): UpdateView | undefined {
  const [view, setView] = useState<UpdateView>();
  useEffect(() => {
    if (!updates) return;
    let current = true;
    const stop = updates.subscribe((next) => current && setView(next));
    updates.state().then(
      (next) => current && setView(next),
      () => undefined,
    );
    return () => {
      current = false;
      stop();
    };
  }, [updates]);
  return view;
}

/** How much of the download has arrived, 0–100, or null while unknown. */
export function downloadPercent(view: UpdateView): number | null {
  if (view.state !== "downloading" || !view.total) return null;
  return Math.min(100, Math.round((view.received / view.total) * 100));
}

/** A release's notes as the sidebar lists them: one entry per bullet or line. */
export function noteLines(notes: string | null): string[] {
  if (!notes) return [];
  return notes
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}
