// Loads one widget's data on its own (11 "Freshness and offline"): again when
// the index's change feed ticks for the workspace (debounced 5 s), when the
// tab regains focus, every 5 minutes for the widgets that depend on the
// clock, and on Refresh. A failed load keeps the last data when it was the
// network, so the widget can say how old it is.
import { useCallback, useEffect, useRef, useState } from "react";
import { errorCodeOf } from "../../lib/errors.js";
import { useIndexApi } from "../../lib/use-index-api.js";

export const CHANGE_DEBOUNCE_MS = 5_000;
export const CLOCK_REFRESH_MS = 5 * 60_000;

export type WidgetData<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T; at: Date; offline: boolean }
  | { kind: "error"; code: string };

export function useWidgetData<T>(
  load: (() => Promise<T>) | undefined,
  options: {
    key: string;
    workspaceId: string;
    clock?: boolean;
    /** Re-runs the load when it changes, as Refresh does. */
    signal?: number;
  },
): { state: WidgetData<T>; retry: () => void } {
  const [result, setResult] = useState<{ key: string; value: WidgetData<T> }>({
    key: options.key,
    value: { kind: "loading" },
  });
  const [tick, setTick] = useState(0);
  const index = useIndexApi();
  const loader = useRef(load);
  const last = useRef<{ key: string; data: T; at: Date } | null>(null);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  const loadable = load !== undefined;

  useEffect(() => {
    loader.current = load;
  });

  useEffect(() => {
    const run = loader.current;
    if (!run) return;
    let live = true;
    run().then(
      (data) => {
        if (!live) return;
        const at = new Date();
        last.current = { key: options.key, data, at };
        setResult({
          key: options.key,
          value: { kind: "ready", data, at, offline: false },
        });
      },
      (error: unknown) => {
        if (!live) return;
        const code = errorCodeOf(error as Error);
        const previous = last.current;
        setResult({
          key: options.key,
          value:
            code === "NETWORK" && previous?.key === options.key
              ? {
                  kind: "ready",
                  data: previous.data,
                  at: previous.at,
                  offline: true,
                }
              : { kind: "error", code },
        });
      },
    );
    return () => {
      live = false;
    };
  }, [options.key, options.signal, tick, loadable]);

  useEffect(() => {
    if (!index) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = index.watchChanges(
      { workspaceId: options.workspaceId },
      (batch) => {
        if (!batch.reset && batch.changes.length === 0) return;
        clearTimeout(timer);
        timer = setTimeout(refresh, CHANGE_DEBOUNCE_MS);
      },
    );
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [index, options.workspaceId, refresh]);

  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!options.clock) return;
    const timer = setInterval(refresh, CLOCK_REFRESH_MS);
    return () => clearInterval(timer);
  }, [options.clock, refresh]);

  const state: WidgetData<T> =
    result.key === options.key ? result.value : { kind: "loading" };
  return { state, retry: refresh };
}
