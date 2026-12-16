// How every screen says that something failed (12 §4.8): what failed and what
// to do next. The raw error is never on screen, only copied for a bug report.
import { TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import packageJson from "../../package.json" with { type: "json" };
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";
import { CopyButton } from "./copy-button.js";
import { Button } from "./ui/button.js";

/** A labelled line of the report; a line with no value is left out. */
export type FailureDetail = readonly [
  label: string,
  value: string | null | undefined,
];

/** A failure as text for a bug report, ending with the app's version. */
export const failureReport = (details: readonly FailureDetail[]) =>
  [
    ...details,
    [
      t("failure.version"),
      t("failure.app", { version: packageJson.version }),
    ] as const,
  ]
    .flatMap(([label, value]) =>
      value ? [t("failure.line", { label, value })] : [],
    )
    .join("\n");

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
  /** What "Copy error details" copies, the raw error first. It is never shown. */
  details?: readonly FailureDetail[] | undefined;
  action?: ReactNode;
  onDismiss?: () => void;
  size?: Size;
  /** `status` for a failure that was already there when the screen opened. */
  role?: "alert" | "status";
}) {
  const { size = "block", role = "alert", details, action } = props;
  const small = size === "card" || size === "row";
  const copy = details && (
    <CopyButton
      variant="ghost"
      size={small ? "xs" : "sm"}
      value={failureReport(details)}
      label={t("failure.copy")}
      // Its icon lines up with the text above it.
      className={cn(
        "text-xs text-muted-foreground",
        size === "row" && "ms-3.5",
        size === "card" && "-ms-2 self-start",
        (size === "block" || size === "page") && !action && "-ms-3",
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
          {copy}
        </div>
      ) : (
        <>
          {message}
          {(action || copy) && (
            <div
              className={cn(
                size === "card"
                  ? "flex flex-col gap-2"
                  : "flex flex-wrap items-center gap-x-2 gap-y-1.5",
                size === "block" && "ps-6",
              )}
            >
              {action}
              {copy}
            </div>
          )}
        </>
      )}
    </div>
  );
}
