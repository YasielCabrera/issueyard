import {
  Check,
  Download,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Button } from "../components/ui/button.js";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "../components/ui/popover.js";
import { Progress } from "../components/ui/progress.js";
import {
  type DesktopUpdates,
  type UpdateView,
  desktopUpdates,
  downloadPercent,
  noteLines,
  useDesktopUpdate,
} from "../lib/desktop-update.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";

/** What the last check the person asked for found, while the app is idle. */
type Asked = "checking" | "current" | { unreachable: string } | null;

const HOVER_MS = 150;
/** How long the button shows its check mark after a check found nothing. */
const CURRENT_MS = 4000;
const RING_RADIUS = 14;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The page draws the update UI, so the shell's own notice stays away. */
export function UpdateTakeOver() {
  useEffect(() => desktopUpdates()?.takeOver(), []);
  return null;
}

/** True while an update waits for the person or is under way. */
export function useUpdatePending(): boolean {
  const [updates] = useState(desktopUpdates);
  const view = useDesktopUpdate(updates);
  return !!view?.enabled && view.state !== "idle";
}

/**
 * The desktop app's update control, at the end of the sidebar's Settings row:
 * a round button whose icon says where the update stands. A click checks,
 * updates or tries again; hovering or focusing it shows the version, the
 * release notes and the download's progress.
 */
export function SidebarUpdateButton(props: {
  updates?: DesktopUpdates | undefined;
}) {
  const [updates] = useState(() => props.updates ?? desktopUpdates());
  const view = useDesktopUpdate(updates);
  const [asked, setAsked] = useState<Asked>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(settle.current);
    },
    [],
  );

  if (!updates || !view?.enabled) return null;

  const later = (next: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), HOVER_MS);
  };
  const hover = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === "mouse") later(true);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === "mouse") later(false);
    },
  };

  const check = async () => {
    clearTimeout(settle.current);
    setAsked("checking");
    try {
      const answer = await updates.check();
      setAsked(answer.state === "idle" ? "current" : null);
      settle.current = setTimeout(() => setAsked(null), CURRENT_MS);
    } catch (error) {
      // Tauri rejects with the command's error string.
      const reason = error instanceof Error ? error.message : String(error);
      setAsked({ unreachable: reason });
    }
    setOpen(true);
  };
  const install = () => {
    setOpen(false);
    void updates.install().catch(() => undefined);
  };
  const act = () => {
    if (view.state === "idle") {
      if (asked !== "checking") void check();
    } else if (view.state === "available" || view.state === "failed") {
      install();
    } else {
      setOpen((was) => !was);
    }
  };

  const idle = view.state === "idle" && asked !== "checking";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button
          ref={button}
          type="button"
          data-slot="sidebar-update"
          aria-label={buttonLabel(view, asked)}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={act}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) setOpen(true);
          }}
          onBlur={() => later(false)}
          {...hover}
          className={cn(
            "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2",
            !idle && "bg-sidebar-accent text-sidebar-accent-foreground",
            view.state === "failed" && "text-destructive-text",
            idle && "group-data-[collapsible=icon]:hidden",
          )}
        >
          <StatusIcon view={view} asked={asked} />
        </button>
      </PopoverAnchor>
      <PopoverContent
        side="right"
        align="end"
        sideOffset={12}
        className="w-80 text-sm"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          // The button toggles the details itself.
          if (button.current?.contains(event.target as Node))
            event.preventDefault();
        }}
        {...hover}
      >
        <Details view={view} asked={asked} onInstall={install} />
      </PopoverContent>
    </Popover>
  );
}

function buttonLabel(view: UpdateView, asked: Asked): string {
  switch (view.state) {
    case "available":
      return t("update.button.available", {
        product: view.product,
        version: view.version,
      });
    case "downloading": {
      const percent = downloadPercent(view);
      return percent === null
        ? t("update.downloading")
        : t("update.downloading.percent", { percent });
    }
    case "installing":
      return t("update.button.installing", { version: view.version });
    case "failed":
      return t("update.button.failed", { version: view.version });
    case "idle":
      if (asked === "checking") return t("update.button.checking");
      if (asked === "current") return t("update.about.current");
      return t("update.button.check");
  }
}

function StatusIcon(props: { view: UpdateView; asked: Asked }) {
  const { view, asked } = props;
  switch (view.state) {
    case "available":
      return (
        <span aria-hidden className="relative grid size-4 place-items-center">
          <Download className="size-4" />
          <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-current ring-2 ring-sidebar-accent" />
        </span>
      );
    case "downloading": {
      const percent = downloadPercent(view);
      return (
        <span aria-hidden className="relative grid size-8 place-items-center">
          <svg
            viewBox="0 0 32 32"
            className="pointer-events-none absolute inset-0 size-full -rotate-90"
          >
            <circle
              cx="16"
              cy="16"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="1.5"
              className="stroke-current opacity-25"
            />
            <circle
              data-slot="sidebar-update-ring"
              cx="16"
              cy="16"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeDasharray={
                percent === null
                  ? `${RING_LENGTH / 4} ${RING_LENGTH}`
                  : RING_LENGTH
              }
              strokeDashoffset={
                percent === null ? 0 : RING_LENGTH * (1 - percent / 100)
              }
              className={cn(
                "transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none",
                percent === null &&
                  "origin-center animate-spin motion-reduce:animate-none",
              )}
            />
          </svg>
          <Download className="size-4" />
        </span>
      );
    }
    case "installing":
      return (
        <LoaderCircle
          aria-hidden
          className="size-4 animate-spin motion-reduce:animate-none"
        />
      );
    case "failed":
      return <TriangleAlert aria-hidden className="size-4" />;
    case "idle":
      if (asked === "current") return <Check aria-hidden className="size-4" />;
      if (asked !== null && typeof asked === "object")
        return <TriangleAlert aria-hidden className="size-4" />;
      return (
        <RefreshCw
          aria-hidden
          className={cn(
            "size-4",
            asked === "checking" && "animate-spin motion-reduce:animate-none",
          )}
        />
      );
  }
}

function Details(props: {
  view: UpdateView;
  asked: Asked;
  onInstall: () => void;
}) {
  const { view, asked, onInstall } = props;
  switch (view.state) {
    case "available": {
      const notes = noteLines(view.notes);
      return (
        <div role="status" className="flex flex-col gap-3">
          <Heading
            title={t("update.available.title", {
              product: view.product,
              version: view.version,
            })}
            text={t("update.button.current", { current: view.current })}
          />
          {notes.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-muted-foreground">
                {t("update.button.notes")}
              </p>
              <ul
                aria-label={t("update.button.notes")}
                className="flex max-h-48 list-disc flex-col gap-1 overflow-y-auto ps-4 text-xs wrap-anywhere"
              >
                {notes.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <Button size="sm" className="w-full" onClick={onInstall}>
            <Download aria-hidden />
            {t("update.about.install")}
          </Button>
          <p className="text-xs text-muted-foreground">
            {t("update.available.text")}
          </p>
        </div>
      );
    }
    case "downloading": {
      const percent = downloadPercent(view);
      return (
        <div className="flex flex-col gap-3">
          <Heading
            title={t("update.button.downloadingTitle", {
              product: view.product,
              version: view.version,
            })}
            text={t("update.button.keepWorking")}
          />
          <div className="flex flex-col gap-1.5">
            <Progress
              value={percent ?? 0}
              aria-label={t("update.downloading")}
              className={cn("h-1.5", percent === null && "animate-pulse")}
            />
            <p
              aria-live="polite"
              className="text-end text-xs text-muted-foreground tabular-nums"
            >
              {percent === null
                ? t("update.downloading")
                : t("update.downloading.percent", { percent })}
            </p>
          </div>
        </div>
      );
    }
    case "installing":
      return (
        <div role="status" aria-live="assertive">
          <Heading
            title={t("update.installing.title", {
              product: view.product,
              version: view.version,
            })}
            text={t("update.installing.text")}
          />
        </div>
      );
    case "failed":
      return (
        <div className="flex flex-col gap-3">
          <div role="alert">
            <Heading
              bad
              title={t("update.failed.title")}
              text={t("update.failed.text", {
                error: view.error,
                product: view.product,
              })}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={onInstall}
          >
            <RefreshCw aria-hidden />
            {t("update.tryAgain")}
          </Button>
        </div>
      );
    case "idle": {
      let status: ReactNode = t("update.about.never");
      let bad = false;
      if (asked === "checking") status = t("update.about.checking");
      else if (asked === "current") status = t("update.about.current");
      else if (asked !== null) {
        status = t("update.about.unreachable", { error: asked.unreachable });
        bad = true;
      }
      return (
        <div role={bad ? "alert" : "status"}>
          <p className="font-medium">
            {t("app.version", { version: view.current })}
          </p>
          <p
            className={cn(
              "mt-0.5 text-xs wrap-anywhere",
              bad ? "text-destructive-text" : "text-muted-foreground",
            )}
          >
            {status}
          </p>
        </div>
      );
    }
  }
}

function Heading(props: { title: string; text: string; bad?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className={cn("font-medium", props.bad && "text-destructive-text")}>
        {props.title}
      </p>
      <p className="text-xs text-pretty text-muted-foreground wrap-anywhere">
        {props.text}
      </p>
    </div>
  );
}
