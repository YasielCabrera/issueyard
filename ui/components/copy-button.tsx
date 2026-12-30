import { Check, Copy, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";
import { Button } from "./ui/button.js";

/** How long a copy button shows its check before it shows Copy again. */
const COPIED_FOR_MS = 2000;

/** Each icon fades, shrinks and blurs out as the other comes in. */
const ICON_SWAP =
  "absolute size-3.5 transition-[opacity,scale,filter] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]";
const ICON_HIDDEN = "scale-50 opacity-0 blur-[2px]";

/**
 * Copies text to the clipboard. `copied` stays true for a moment after a
 * copy lands; a refused copy shows `failed` in a toast instead.
 */
export function useCopy(failed: string) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resetTimer.current), []);
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        clearTimeout(resetTimer.current);
        resetTimer.current = setTimeout(() => setCopied(false), COPIED_FOR_MS);
      },
      () => toast.error(failed),
    );
  return { copied, copy };
}

/** Copies text from a menu item, and says so in a toast. */
export const copyWithToast = (text: string, message = t("common.copied")) =>
  void navigator.clipboard.writeText(text).then(() => toast(message));

/** The Copy icon, or another one, which turns into a check while `copied`. */
export function CopyIcon(props: { copied: boolean; icon?: LucideIcon }) {
  const Icon = props.icon ?? Copy;
  return (
    <span className="relative inline-flex size-3.5 shrink-0 items-center justify-center">
      <Icon
        aria-hidden
        className={cn(ICON_SWAP, props.copied && ICON_HIDDEN)}
      />
      <Check
        aria-hidden
        className={cn(ICON_SWAP, !props.copied && ICON_HIDDEN)}
      />
    </span>
  );
}

type CopyProps = Omit<ComponentProps<typeof Button>, "value" | "onClick"> & {
  value: string;
  /** What the button copies, such as "Copy link". */
  label: string;
};

/** A button that copies `value`, named by what it copies. It reads "Copied" for a moment, at the same width. */
export function CopyButton({
  value,
  label,
  icon,
  ...button
}: CopyProps & { icon?: LucideIcon }) {
  const { copied, copy } = useCopy(t("common.copyFailed"));
  return (
    <Button
      type="button"
      variant="outline"
      {...button}
      aria-label={copied ? t("common.copied") : label}
      onClick={() => copy(value)}
    >
      <CopyIcon copied={copied} icon={icon} />
      <span
        aria-hidden
        className="grid justify-items-start *:col-start-1 *:row-start-1"
      >
        <span className={cn(copied && "invisible")}>{label}</span>
        <span className={cn(!copied && "invisible")}>{t("common.copied")}</span>
      </span>
    </Button>
  );
}

/** An icon that copies `value`, to sit beside the short name of a long value. */
export function CopyIconButton({
  value,
  label,
  className,
  ...button
}: CopyProps) {
  const { copied, copy } = useCopy(t("common.copyFailed"));
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      title={label}
      {...button}
      aria-label={copied ? t("common.copied") : label}
      className={cn("text-muted-foreground hover:text-foreground", className)}
      onClick={() => copy(value)}
    >
      <CopyIcon copied={copied} />
    </Button>
  );
}
