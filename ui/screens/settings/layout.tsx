import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "failed"; code: string; retry: () => void };

/**
 * The autosave state of a settings page (12 §5.9): every change saves when
 * it commits, the header says "Saving…", "Saved" or the error with Retry,
 * and controls never freeze while saving.
 */
export function useSaveState() {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const latest = useRef(0);
  const save = useCallback((run: () => Promise<unknown>) => {
    const id = ++latest.current;
    setState({ kind: "saving" });
    const attempt = () =>
      run().then(
        () => {
          if (latest.current === id) setState({ kind: "saved" });
        },
        (error: unknown) => {
          if (latest.current !== id) return;
          setState({
            kind: "failed",
            code: errorCodeOf(
              error as { message?: string; code?: string; kind?: string },
            ),
            retry: () => {
              setState({ kind: "saving" });
              void attempt();
            },
          });
        },
      );
    return attempt();
  }, []);
  return { state, save };
}

export function SettingsPage(props: {
  title: string;
  description: string;
  save?: SaveState;
  action?: ReactNode;
  /** Above the title: the About page's courtyard. */
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="settings-page"
      className="mx-auto w-full max-w-3xl px-8 py-10"
    >
      {props.banner}
      <header className="mb-10 flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            {props.title}
          </h1>
          <p className="text-sm text-muted-foreground">{props.description}</p>
        </div>
        {props.save && <SaveNote state={props.save} />}
        {props.action}
      </header>
      <div className="flex flex-col gap-10">{props.children}</div>
    </div>
  );
}

function SaveNote(props: { state: SaveState }) {
  const { state } = props;
  if (state.kind === "idle") return null;
  if (state.kind === "failed") {
    return (
      <p
        role="alert"
        className="flex items-center gap-2 text-xs text-destructive-text"
      >
        <TriangleAlert aria-hidden className="size-3.5" />
        {errorSentence(state.code)}
        <Button size="sm" variant="ghost" onClick={state.retry}>
          {t("settings.retry")}
        </Button>
      </p>
    );
  }
  return (
    <p
      role="status"
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      {state.kind === "saving" ? (
        <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
      ) : (
        <Check aria-hidden className="size-3.5" />
      )}
      {state.kind === "saving" ? t("settings.saving") : t("settings.saved")}
    </p>
  );
}

/** A group: a heading, an optional line, rows; a hairline above every group but the first. */
export function SettingsGroup(props: {
  title: string;
  description?: string;
  action?: ReactNode;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col border-t pt-10 first:border-t-0 first:pt-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h2
            className={cn(
              "text-sm font-medium",
              props.danger && "text-destructive-text",
            )}
          >
            {props.title}
          </h2>
          {props.description && (
            <p className="text-xs text-muted-foreground">{props.description}</p>
          )}
        </div>
        {props.action}
      </div>
      <div className="flex flex-col">{props.children}</div>
    </section>
  );
}

/**
 * A row: name and explanation at the start, the control in an 11rem column
 * at the end. A `stacked` row puts its value under the name at full width,
 * for values that outgrow the column: paths, URLs, free text.
 */
export function SettingsRow(props: {
  label: string;
  description?: string;
  htmlFor?: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 py-4",
        !props.stacked && "sm:flex-row sm:items-center sm:gap-8",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={props.htmlFor} className="text-sm">
          {props.label}
        </label>
        {props.description && (
          <p className="text-xs text-muted-foreground">{props.description}</p>
        )}
      </div>
      {props.stacked ? (
        <div data-slot="settings-value" className="min-w-0">
          {props.children}
        </div>
      ) : (
        <div
          data-slot="settings-control"
          className="w-full sm:w-44 sm:shrink-0"
        >
          {props.children}
        </div>
      )}
    </div>
  );
}
