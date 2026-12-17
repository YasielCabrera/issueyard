// The pieces the steps of the Pair agent dialog are made of.
import { ChevronRight, LoaderCircle, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { Input } from "../../../components/ui/input.js";
import { t } from "../../../strings/index.js";
import { Field } from "./access-fields.js";

export function Choice(props: {
  icon: LucideIcon;
  title: string;
  text: string;
  disabled?: boolean;
  onChoose: () => void;
}) {
  const { icon: Icon } = props;
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onChoose}
      className="flex items-center gap-3 rounded-md px-3 py-3 text-start outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:hover:bg-transparent"
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={
            props.disabled
              ? "text-sm font-medium text-muted-foreground"
              : "text-sm font-medium"
          }
        >
          {props.title}
        </span>
        <span className="text-xs text-pretty wrap-anywhere text-muted-foreground">
          {props.text}
        </span>
      </span>
      {!props.disabled && (
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
    </button>
  );
}

export function Waiting(props: { text: string }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 text-sm text-muted-foreground"
    >
      <LoaderCircle
        aria-hidden
        className="mt-0.5 size-4 shrink-0 animate-spin"
      />
      {props.text}
    </p>
  );
}

type TextFieldProps = {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
};

export function NameField(props: TextFieldProps) {
  const id = useId();
  return (
    <Field
      label={t("settings.agents.label")}
      htmlFor={id}
      hint={t("settings.agents.labelHint")}
      error={props.error}
      errorId={`${id}-note`}
    >
      <Input
        id={id}
        value={props.value}
        maxLength={80}
        autoComplete="off"
        aria-invalid={props.error ? true : undefined}
        aria-describedby={`${id}-note`}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Field>
  );
}

export function CodeField(props: TextFieldProps) {
  const id = useId();
  return (
    <Field
      label={t("settings.agents.typedCode")}
      htmlFor={id}
      error={props.error}
      errorId={`${id}-note`}
    >
      <Input
        id={id}
        autoFocus
        value={props.value}
        maxLength={16}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? `${id}-note` : undefined}
        className="font-mono uppercase"
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Field>
  );
}

export function FingerprintField(props: TextFieldProps) {
  const id = useId();
  return (
    <Field
      label={t("settings.agents.fingerprint")}
      htmlFor={id}
      hint={t("settings.agents.fingerprintHint")}
      error={props.error}
      errorId={`${id}-note`}
    >
      <Input
        id={id}
        autoFocus
        value={props.value}
        maxLength={8}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={`${id}-note`}
        className="font-mono"
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Field>
  );
}
