import { ImageUp, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { LogoError, logoDataUrl } from "../lib/logo-image.js";
import { t } from "../strings/index.js";
import { Tile } from "./tile.js";
import { Button } from "./ui/button.js";

/** The logo a settings row shows in place of its text field. */
export function LogoPreview(props: {
  icon: string;
  color: string | null | undefined;
}) {
  return (
    <span role="img" aria-label={t("logo.current")}>
      <Tile
        icon={props.icon}
        color={props.color}
        fallback=""
        className="size-9 rounded-md border"
      />
    </span>
  );
}

const PROBLEM = {
  notImage: "logo.notImage",
  tooLarge: "logo.tooLarge",
  unreadable: "logo.unreadable",
} as const;

/**
 * Upload logo and Remove logo for a workspace's or project's tile icon
 * (03 "Tile icons"). `onChange` gets the shrunk image's data URL, or null
 * when the logo is removed.
 */
export function LogoPicker(props: {
  hasLogo: boolean;
  disabled?: boolean;
  onChange: (logo: string | null) => void;
  /** Turns a file into the icon; tests pass a fake. */
  convert?: (file: File) => Promise<string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File) => {
    setBusy(true);
    try {
      props.onChange(await (props.convert ?? logoDataUrl)(file));
    } catch (error) {
      toast.error(
        t(
          error instanceof LogoError
            ? PROBLEM[error.problem]
            : "logo.unreadable",
          { name: file.name },
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const upload = t(props.hasLogo ? "logo.change" : "logo.upload");
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,.ico"
        className="hidden"
        data-testid="logo-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pick(file);
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        className="size-7 shrink-0"
        aria-label={upload}
        title={upload}
        ref={button}
        disabled={props.disabled || busy}
        onClick={() => input.current?.click()}
      >
        <ImageUp aria-hidden />
      </Button>
      {props.hasLogo && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0"
          aria-label={t("logo.remove")}
          title={t("logo.remove")}
          disabled={props.disabled || busy}
          onClick={() => {
            props.onChange(null);
            button.current?.focus();
          }}
        >
          <X aria-hidden />
        </Button>
      )}
    </>
  );
}
