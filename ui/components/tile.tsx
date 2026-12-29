import { isImageIcon } from "../../document-models/shared/rules.js";
import { cn } from "../lib/utils.js";

/** Black or white, whichever reads better on the hex color `background`. */
export function textOn(background: string): "#000" | "#fff" {
  const hex =
    background.length === 4
      ? background.slice(1).replace(/./g, "$&$&")
      : background.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.179 ? "#000" : "#fff";
}

/**
 * A workspace's or project's tile (12 §4.1): its logo, else its icon or
 * `fallback` on its color. Without a color, `className` gives the tile its
 * tone; a logo without one sits on no background.
 */
export function Tile(props: {
  icon: string | null | undefined;
  color: string | null | undefined;
  fallback: string;
  className?: string;
}) {
  const logo = props.icon && isImageIcon(props.icon) ? props.icon : null;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center",
        props.className,
        logo && "overflow-hidden bg-transparent",
      )}
      style={
        props.color
          ? { backgroundColor: props.color, color: textOn(props.color) }
          : undefined
      }
    >
      {logo ? (
        <img
          src={logo}
          alt=""
          draggable={false}
          className="size-full object-contain"
        />
      ) : (
        props.icon || props.fallback
      )}
    </span>
  );
}

/** A workspace's tile (12 §4.1): its logo, else its icon or first letter on its color. */
export function WorkspaceTile(props: {
  name: string;
  icon?: string | null;
  color?: string | null;
}) {
  return (
    <Tile
      icon={props.icon}
      color={props.color}
      fallback={props.name.slice(0, 1).toUpperCase()}
      className="size-6 rounded-md bg-primary text-xs font-semibold text-primary-foreground"
    />
  );
}
