import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import {
  CLIENT_VERSION,
  setMinimumClientVersion,
  updateRequiredFor,
} from "../lib/client-gate.js";
import { useIndexApi } from "../lib/use-index-api.js";
import { t } from "../strings/index.js";

/**
 * Blocks writes and says "Update required" when the Switchboard's
 * `minimumClientVersion` is above this build's version. Queries keep
 * answering, so the screens behind it still show their data.
 */
export function UpdateRequired() {
  const api = useIndexApi();
  const [minimum, setMinimum] = useState<string>();
  useEffect(() => {
    let current = true;
    api?.serverInfo().then(
      (info) => {
        if (!current) return;
        setMinimumClientVersion(info.minimumClientVersion);
        setMinimum(updateRequiredFor());
      },
      () => {},
    );
    return () => {
      current = false;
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
