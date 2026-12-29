import { useRef, useState, type ComponentProps } from "react";
import { Input } from "./ui/input.js";

/**
 * A text input that commits on Enter or blur and reverts on Escape (05
 * "Editing"). `onCommit` gets the trimmed value and is skipped when it is
 * unchanged or empty and `allowEmpty` is off.
 */
export function CommitInput({
  value,
  onCommit,
  allowEmpty = false,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: string;
  onCommit: (value: string) => void;
  allowEmpty?: boolean;
}) {
  // Enter can be followed by blur before Reactor acknowledges the new value.
  // Escape also blurs before React has applied the reverted draft.
  const skipBlur = useRef(false);
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => {
    const next = draft.trim();
    if (next === value || (!allowEmpty && next === "")) {
      setDraft(value);
      return;
    }
    onCommit(next);
  };
  return (
    <Input
      {...props}
      value={draft}
      onChange={(e) => {
        skipBlur.current = false;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (!skipBlur.current) commit();
        skipBlur.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!skipBlur.current) commit();
          skipBlur.current = true;
        } else if (e.key === "Escape") {
          skipBlur.current = true;
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** A color well over a hex value; the value is data, not a token (12 §3.3). */
export function ColorInput(props: {
  value: string;
  label: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(props.value);
  const [shown, setShown] = useState(props.value);
  if (props.value !== shown) {
    setShown(props.value);
    setDraft(props.value);
  }
  return (
    <input
      type="color"
      aria-label={props.label}
      disabled={props.disabled}
      value={draft}
      className="size-7 shrink-0 cursor-pointer rounded-sm border bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== props.value) props.onCommit(draft);
      }}
    />
  );
}
