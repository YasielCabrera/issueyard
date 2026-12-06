import { useEffect } from "react";

/** How often a screen that couldn't reach its owner tries again. */
export const RECONNECT_MS = 10_000;

/** While `offline`, calls `retry` every `RECONNECT_MS` and when the browser reports it is online. */
export function useReconnect(offline: boolean, retry: () => void) {
  useEffect(() => {
    if (!offline) return;
    const timer = setInterval(retry, RECONNECT_MS);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [offline, retry]);
}
