import { useEffect, useState } from "react";
import type { FailureDetail } from "../components/failure.js";
import { formatDateTime, t } from "../strings/index.js";
import { rawError } from "./errors.js";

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
  | {
      state: "idle";
      /** The last check reached the feed and found nothing newer. */
      latest: boolean;
    }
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

/** The updater's error when it could neither install nor put the app back (tauri-plugin-updater). */
const APP_MOVED = "to restore the previous app";

/** What to do after an install failed, and its details, for `Failure`. */
export function installFailure(
  view: Extract<UpdateView, { state: "failed" }>,
): { text: string; details: FailureDetail[] } {
  return {
    text: view.error.includes(APP_MOVED)
      ? t("update.failed.moved", { product: view.product })
      : t("update.failed.text", { current: view.current }),
    details: [
      [t("failure.error"), view.error],
      [
        t("update.failed.update"),
        t("update.failed.versions", {
          current: view.current,
          version: view.version,
        }),
      ],
    ],
  };
}

/** A check that couldn't reach the feed: the raw error and when. */
export type FailedCheck = { error: string; at: Date };

/** Tauri rejects with the command's error string. */
export const failedCheck = (error: unknown): FailedCheck => ({
  error: rawError(error),
  at: new Date(),
});

export const checkDetails = (failed: FailedCheck): FailureDetail[] => [
  [t("failure.error"), failed.error],
  [t("failure.time"), formatDateTime(failed.at)],
];
