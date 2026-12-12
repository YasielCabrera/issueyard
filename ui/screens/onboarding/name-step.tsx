import { Check } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  DISPLAY_NAME_MAX,
  displayNameOf,
} from "../../../document-models/shared/display-name.js";
import {
  handleFromName,
  handleOf,
} from "../../../document-models/shared/handles.js";
import { Identicon } from "../../components/identicon.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { errorSentence } from "../../lib/errors.js";
import { errorCode } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";

/**
 * What the step is for: a new account before its first workspace, an
 * account from before names that opens `workspace` next, or an invitee
 * about to join `workspace`.
 */
export type NameStepContext =
  | { kind: "new" }
  | { kind: "existing"; workspace: string }
  | { kind: "invite"; workspace: string };

/**
 * The required name (04 "First run") with a preview of how teammates see
 * it. An error onSubmit throws shows under the field.
 */
export function NameStep(props: {
  context: NameStepContext;
  address: string;
  /** The Renown username, which starts as the name when there is one. */
  renownName?: string | null;
  onSubmit: (name: string) => Promise<void>;
  onSignOut?: () => void;
  /** Shown above the form, as the invite's workspace and inviter. */
  header?: ReactNode;
}) {
  const { context } = props;
  const [name, setName] = useState(props.renownName ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const valid = displayNameOf(name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (valid === null || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await props.onSubmit(valid);
    } catch (failure) {
      setError(errorCode(failure));
      setSaving(false);
      field.current?.focus();
    }
  }

  const button =
    context.kind === "existing"
      ? t("onboarding.name.continueTo", { workspace: context.workspace })
      : context.kind === "invite"
        ? t("onboarding.name.join")
        : t("onboarding.name.continue");
  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => void submit(e)}>
      {props.header}
      {context.kind !== "existing" && (
        <SetupSteps last={context.kind === "invite" ? "join" : "workspace"} />
      )}
      {context.kind !== "invite" && (
        <div className="flex flex-col gap-1 text-center">
          <h1 className="text-lg font-semibold">
            {context.kind === "existing"
              ? t("onboarding.name.existing.title")
              : t("onboarding.name.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {context.kind === "existing"
              ? t("onboarding.name.existing.body")
              : t("onboarding.name.body")}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="display-name">
          {t("onboarding.name.label")}
          <span
            aria-hidden
            className="text-xs font-normal text-muted-foreground"
          >
            {t("onboarding.name.required")}
          </span>
        </Label>
        <Input
          ref={field}
          id="display-name"
          autoFocus
          required
          autoComplete="name"
          maxLength={DISPLAY_NAME_MAX}
          value={name}
          placeholder={t("onboarding.name.placeholder")}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={error ? "display-name-error" : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError(undefined);
          }}
        />
        {context.kind === "invite" && props.renownName && (
          <p className="text-xs text-muted-foreground">
            {t("onboarding.name.fromRenown")}
          </p>
        )}
        {error && (
          <p
            id="display-name-error"
            role="alert"
            className="text-xs text-destructive-text"
          >
            {errorSentence(error)}
          </p>
        )}
      </div>
      <NamePreview
        name={name.trim()}
        address={props.address}
        renownName={props.renownName}
        showHandle={context.kind !== "existing"}
        title={
          context.kind === "invite"
            ? t("onboarding.name.preview.titleIn", {
                workspace: context.workspace,
              })
            : t("onboarding.name.preview.title")
        }
      />
      <Button
        type="submit"
        size="lg"
        className="w-full"
        disabled={valid === null || saving}
      >
        {saving ? t("onboarding.name.saving") : button}
      </Button>
      {props.onSignOut && (
        <p className="text-center text-xs text-muted-foreground">
          {t("onboarding.name.signedIn")}
          {" · "}
          <button
            type="button"
            className="underline underline-offset-4 hover:text-foreground"
            onClick={props.onSignOut}
          >
            {t("account.signOut")}
          </button>
        </p>
      )}
    </form>
  );
}

function SetupSteps(props: { last: "workspace" | "join" }) {
  const steps = [
    { label: t("onboarding.name.step.signIn"), state: "done" },
    { label: t("onboarding.name.step.name"), state: "current" },
    {
      label:
        props.last === "join"
          ? t("onboarding.name.step.join")
          : t("onboarding.name.step.workspace"),
      state: "next",
    },
  ] as const;
  return (
    <ol
      aria-label={t("onboarding.name.steps")}
      className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground"
    >
      {steps.map((step, index) => (
        <li
          key={step.label}
          aria-current={step.state === "current" ? "step" : undefined}
          className={cn(
            "flex items-center gap-1.5",
            index > 0 && "before:h-px before:w-4 before:bg-border",
            step.state === "current" && "font-medium text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-[18px] place-items-center rounded-full border text-[11px]",
              step.state === "done" &&
                "border-primary bg-primary text-primary-foreground",
              step.state === "current" && "border-foreground",
            )}
          >
            {step.state === "done" ? <Check className="size-3" /> : index + 1}
          </span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

/** The name step's live preview (04 "First run"). */
export function NamePreview(props: {
  name: string;
  address: string;
  renownName?: string | null;
  title: string;
  /** False for an existing account, whose handle a name changes only when it is the address stand-in. */
  showHandle: boolean;
}) {
  const empty = props.name === "";
  const shown = empty ? t("onboarding.name.preview.empty") : props.name;
  const handle = empty
    ? t("onboarding.name.preview.emptyHandle")
    : (handleFromName(props.name) ?? handleOf(props.renownName, props.address));
  const placeholder = empty && "italic text-muted-foreground";
  const row = "flex min-w-0 items-center gap-2 text-[13px]";
  const key = "w-[72px] shrink-0 text-[11px] text-muted-foreground";
  return (
    <section
      aria-label={props.title}
      data-testid="name-preview"
      className="flex flex-col gap-2.5 rounded-lg border bg-background p-3"
    >
      <p className="text-xs font-medium text-muted-foreground">{props.title}</p>
      <div className={row}>
        <span className={key}>{t("onboarding.name.preview.sidebar")}</span>
        <Identicon seed={props.address} size={20} />
        <span className={cn("truncate", placeholder)}>{shown}</span>
      </div>
      <div className={row}>
        <span className={key}>{t("onboarding.name.preview.comment")}</span>
        <span className="truncate">
          <b className={cn("font-medium", placeholder)}>{shown}</b>{" "}
          <span className="text-muted-foreground">
            {t("onboarding.name.preview.commented")}
          </span>
        </span>
      </div>
      <div className={row}>
        <span className={key}>{t("onboarding.name.preview.mention")}</span>
        <span
          className={cn(
            "truncate rounded-sm bg-accent px-1 font-medium",
            placeholder,
          )}
        >
          @{shown}
        </span>
      </div>
      {props.showHandle && (
        <div className={row}>
          <span className={key}>{t("onboarding.name.preview.handle")}</span>
          <span className="truncate text-muted-foreground">@{handle}</span>
        </div>
      )}
    </section>
  );
}
