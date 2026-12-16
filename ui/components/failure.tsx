// How every screen says that something failed (12 §4.8): what failed, what
// to do next, and the raw error under "Show details", ready to copy.
import { ChevronRight, TriangleAlert, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import packageJson from "../../package.json" with { type: "json" };
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";
import { CopyIconButton } from "./copy-button.js";
import { Button } from "./ui/button.js";

/** A labelled line of the details; a line with no value is left out. */
export type FailureDetail = readonly [
  label: string,
  value: string | null | undefined,
];

/** The details of a failure as lines to show and to paste in a bug report. */
export function failureLines(details: readonly FailureDetail[]) {
  return [
    ...details,
    [
      t("failure.version"),
      t("failure.app", { version: packageJson.version }),
    ] as const,
  ].flatMap(([label, value]) => (value ? [[label, value] as const] : []));
}

export const failureReport = (details: readonly FailureDetail[]) =>
  failureLines(details)
    .map(([label, value]) => t("failure.line", { label, value }))
    .join("\n");

/** "Show details" and "Hide details", for a block that opens in place. */
export function DetailsToggle(props: {
  open: boolean;
  /** The id of the block it opens. */
  controls: string;
  onToggle: () => void;
  size?: "xs" | "sm";
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size={props.size ?? "sm"}
      className={cn("text-xs text-muted-foreground", props.className)}
      aria-expanded={props.open}
      aria-controls={props.open ? props.controls : undefined}
      onClick={props.onToggle}
    >
      <ChevronRight
        aria-hidden
        className={cn(
          "size-3.5 transition-transform duration-150",
          props.open && "rotate-90",
        )}
      />
      {props.open ? t("common.hideDetails") : t("common.showDetails")}
    </Button>
  );
}

/** Runs once, when the details open: a new function each render would scroll again. */
const scrollToDetails = (el: HTMLElement | null) =>
  el?.scrollIntoView({ block: "nearest" });

/**
 * `page` fills a pane and has a heading, `block` sits in a settings row or a
 * dialog, `card` in a narrow popover, and `row` in a list on one line.
 */
type Size = "page" | "block" | "card" | "row";

export function Failure(props: {
  /** What failed, in plain words. */
  title: string;
  /** What to do next. */
  text?: string | undefined;
  /** The raw error first. Without details there is no "Show details". */
  details?: readonly FailureDetail[] | undefined;
  action?: ReactNode;
  onDismiss?: () => void;
  size?: Size;
  /** `status` for a failure that was already there when the screen opened. */
  role?: "alert" | "status";
}) {
  const { size = "block", role = "alert", details, action } = props;
  const [open, setOpen] = useState(false);
  const id = useId();
  const small = size === "card" || size === "row";
  const toggle = details && (
    <DetailsToggle
      open={open}
      controls={id}
      onToggle={() => setOpen(!open)}
      size={small ? "xs" : "sm"}
      // Its chevron lines up with the text above it.
      className={cn(
        size === "row" && "ms-3.5",
        size === "card" && "-ms-2 self-start",
        size === "block" && !action && "-ms-3",
        size === "page" && !action && "-ms-3",
      )}
    />
  );
  const message =
    size === "page" ? (
      <div role={role} className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{props.title}</h2>
        {props.text && (
          <p className="text-sm text-muted-foreground">{props.text}</p>
        )}
      </div>
    ) : (
      <div className="flex min-w-0 items-start gap-2">
        <TriangleAlert
          aria-hidden
          className={cn(
            "shrink-0 text-destructive-text",
            small ? "mt-px size-3.5" : "mt-0.5 size-4",
          )}
        />
        <div
          role={role}
          className={cn(
            "min-w-0 flex-1 text-pretty wrap-anywhere",
            small ? "text-xs" : "text-sm",
          )}
        >
          <p
            className={cn(
              size === "row" ? "inline" : "font-medium",
              size === "card" && "text-sm",
            )}
          >
            {props.title}
          </p>{" "}
          {props.text && (
            <p
              className={cn(
                "text-muted-foreground",
                size === "row" ? "inline" : "mt-0.5",
              )}
            >
              {props.text}
            </p>
          )}
        </div>
        {props.onDismiss && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("failure.dismiss")}
            title={t("failure.dismiss")}
            className="text-muted-foreground"
            onClick={props.onDismiss}
          >
            <X aria-hidden />
          </Button>
        )}
      </div>
    );
  return (
    <div data-slot="failure" className="flex min-w-0 flex-col gap-2.5">
      {size === "row" ? (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
          {message}
          {action}
          {toggle}
        </div>
      ) : (
        <>
          {message}
          {(action || toggle) && (
            <div
              className={cn(
                size === "card"
                  ? "flex flex-col gap-2"
                  : "flex flex-wrap items-center gap-x-2 gap-y-1.5",
                size === "block" && "ps-6",
              )}
            >
              {action}
              {toggle}
            </div>
          )}
        </>
      )}
      {details && open && (
        <div
          id={id}
          ref={scrollToDetails}
          className={cn(
            "relative rounded-lg bg-muted text-xs",
            size === "block" && "ms-6",
            size === "row" && "ms-5.5",
          )}
        >
          <dl
            tabIndex={0}
            aria-label={t("failure.details")}
            className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-lg py-2.5 ps-3 pe-10 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {failureLines(details).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="wrap-anywhere whitespace-pre-wrap select-text">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <CopyIconButton
            value={failureReport(details)}
            label={t("failure.copy")}
            className="absolute end-1.5 top-1.5 hover:bg-background"
          />
        </div>
      )}
    </div>
  );
}
