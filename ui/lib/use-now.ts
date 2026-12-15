// One minute tick for the whole app: every component that shows a time that
// changes with the clock re-renders once a minute from the same timer.
import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;

const listeners = new Set<() => void>();
let ticks = 0;
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => {
    ticks += 1;
    for (const notify of listeners) notify();
  }, MINUTE_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

const still = () => () => undefined;
const tick = () => ticks;

/**
 * The current time, rendered again every minute while `live`. Pass false
 * where nothing shown can change with the clock, so the component doesn't
 * wake up for nothing.
 */
export function useNow(live = true): Date {
  useSyncExternalStore(live ? subscribe : still, tick, tick);
  return new Date();
}
