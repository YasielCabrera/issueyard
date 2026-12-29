import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import {
  CLIENT_VERSION,
  setMinimumClientVersion,
  updateRequiredFor,
} from "../lib/client-gate.js";
import { useIndexApi } from "../lib/use-index-api.js";
import { t } from "../strings/index.js";

const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const RECHECK_MS = 10 * 60_000;

/**
 * Blocks writes and says "Update required" when the Switchboard's
 * `minimumClientVersion` is above this build's version. Queries keep
 * answering, so the screens behind it still show their data. A failed check
 * retries with a capped backoff; a good one repeats every ten minutes and
 * whenever the window regains focus or the network returns. Writes are never
 * held while a check is pending: Connect is local-first and works offline.
 */
export function UpdateRequired() {
  const api = useIndexApi();
  const [result, setResult] = useState<{ api: typeof api; minimum?: string }>();
  const minimum = result?.api === api ? result?.minimum : undefined;
  useEffect(() => {
    setMinimumClientVersion(undefined);
    if (!api) return;
    let current = true;
    let running = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (running) return;
      running = true;
      clearTimeout(timer);
      let delay = RECHECK_MS;
      try {
        const info = await api.serverInfo();
        if (!current) return;
        failures = 0;
        setMinimumClientVersion(info.minimumClientVersion);
        setResult({ api, minimum: updateRequiredFor() });
      } catch {
        delay = Math.min(RETRY_FIRST_MS * 2 ** failures++, RETRY_MAX_MS);
      } finally {
        running = false;
      }
      if (current) timer = setTimeout(() => void check(), delay);
    };
    const recheck = () => void check();
    void check();
    window.addEventListener("focus", recheck);
    window.addEventListener("online", recheck);
    return () => {
      current = false;
      clearTimeout(timer);
      window.removeEventListener("focus", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [api]);
  if (!minimum) return null;
  return (
    <div
      role="alert"
      className="flex min-h-9 items-center gap-2 bg-muted px-4 py-1 text-xs"
    >
      <Download aria-hidden className="size-3.5 text-warning" />
      <span className="font-medium">{t("update.required")}</span>
      <span className="flex-1 text-muted-foreground">
        {t("update.explain", { minimum, current: CLIENT_VERSION })}
      </span>
    </div>
  );
}
