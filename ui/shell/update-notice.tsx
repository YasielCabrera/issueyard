import { Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.js";
import {
  type DesktopUpdates,
  desktopUpdates,
  downloadPercent,
  useDesktopUpdate,
} from "../lib/desktop-update.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";

/** How long the card stays before it folds into the pill. */
const SHOW_MS = 4000;

/**
 * The desktop app's update notice, in the app's own look: it takes over the
 * one the shell draws (update-notice.js). A card drops from the top when a
 * newer version is found and folds into a pill after a few seconds; the pill
 * shows the download's progress, and a card says when the app restarts.
 */
export function UpdateNotice(props: { updates?: DesktopUpdates | undefined }) {
  const [updates] = useState(() => props.updates ?? desktopUpdates());
  useEffect(() => updates?.takeOver(), [updates]);
  const view = useDesktopUpdate(updates);
  // The card folds once per state and version: a newer version, or another
  // failure after Try again, drops it again.
  const key =
    view && view.state !== "idle" ? `${view.state}:${view.version}` : "";
  const [folded, setFolded] = useState<string>();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (view?.state !== "available" || folded === key || held) return;
    const timer = setTimeout(() => setFolded(key), SHOW_MS);
    return () => clearTimeout(timer);
  }, [view?.state, key, folded, held]);

  if (!updates || !view?.enabled || view.state === "idle") return null;
  const open =
    view.state === "installing" ||
    ((view.state === "available" || view.state === "failed") && folded !== key);
  const install = () => {
    setFolded(undefined);
    void updates.install().catch(() => undefined);
  };
  const fold = () => setFolded(key);
  const hold = (on: boolean) => () => setHeld(on);

  let content: ReactNode;
  if (open) {
    const failed = view.state === "failed";
    content = (
      <div
        role={failed ? "alert" : "status"}
        aria-live={view.state === "installing" ? "assertive" : "polite"}
        onPointerEnter={hold(true)}
        onPointerLeave={hold(false)}
        onFocus={hold(true)}
        onBlur={hold(false)}
        className={cn(
          "pointer-events-auto w-[min(380px,calc(100vw-32px))] rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg animate-in fade-in slide-in-from-top-2 motion-reduce:animate-none",
          failed && "border-destructive",
        )}
      >
        {view.state === "installing" ? (
          <NoticeText
            title={t("update.installing.title", {
              product: view.product,
              version: view.version,
            })}
            text={t("update.installing.text")}
          />
        ) : view.state === "failed" ? (
          <NoticeText
            title={t("update.failed.title")}
            text={t("update.failed.text", {
              error: view.error,
              product: view.product,
            })}
          />
        ) : (
          <NoticeText
            title={t("update.available.title", {
              product: view.product,
              version: view.version,
            })}
            text={t("update.available.text")}
          />
        )}
        {view.state !== "installing" && (
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={install}>
              {failed ? t("update.tryAgain") : t("update.now")}
            </Button>
            <Button size="sm" variant="ghost" onClick={fold}>
              {t("update.later")}
            </Button>
          </div>
        )}
      </div>
    );
  } else if (view.state === "available" || view.state === "downloading") {
    const percent = downloadPercent(view);
    const downloading = view.state === "downloading";
    content = (
      <Button
        variant="outline"
        size="sm"
        aria-live="polite"
        disabled={downloading}
        title={
          downloading
            ? undefined
            : t("update.pill.label", {
                product: view.product,
                version: view.version,
              })
        }
        onClick={install}
        className="pointer-events-auto relative overflow-hidden rounded-full bg-popover text-popover-foreground shadow-lg animate-in fade-in zoom-in-95 disabled:opacity-100 motion-reduce:animate-none dark:bg-popover"
      >
        <Download aria-hidden className="text-muted-foreground" />
        <span className="tabular-nums">
          {!downloading
            ? t("update.pill", { version: view.version })
            : percent === null
              ? t("update.downloading")
              : t("update.downloading.percent", { percent })}
        </span>
        {percent !== null && (
          <span
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary transition-transform motion-reduce:transition-none"
            style={{ transform: `scaleX(${percent / 100})` }}
          />
        )}
      </Button>
    );
  } else {
    return null;
  }

  return (
    <div
      data-slot="update-notice"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center"
    >
      {content}
    </div>
  );
}

function NoticeText(props: { title: string; text: string }) {
  return (
    <>
      <p className="text-sm font-medium">{props.title}</p>
      <p className="mt-1 text-sm text-pretty text-muted-foreground">
        {props.text}
      </p>
    </>
  );
}
