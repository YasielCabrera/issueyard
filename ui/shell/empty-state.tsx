import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Spot, type SpotName, type SpotSize } from "./art.js";

type Visual =
  | { icon: LucideIcon; art?: never; size?: never }
  | { art: SpotName; size?: SpotSize; icon?: never };

/** A screen with nothing to show (12 §4.5): centered spot illustration (or
 * icon), line, one more line and at most one button, the screen's main
 * action. */
export function EmptyState(
  props: Visual & {
    title: string;
    description?: string;
    action?: ReactNode;
    role?: "status";
    children?: ReactNode;
  },
) {
  return (
    <div
      role={props.role}
      className="flex h-full min-h-64 flex-col items-center justify-center gap-1 p-8 text-center"
    >
      {props.art ? (
        <Spot name={props.art} size={props.size ?? "lg"} className="mb-3" />
      ) : (
        <props.icon aria-hidden className="mb-2 size-8 text-muted-foreground" />
      )}
      <p className="text-sm font-medium">{props.title}</p>
      {props.description && (
        <p className="text-xs text-muted-foreground">{props.description}</p>
      )}
      {props.action && <div className="mt-4">{props.action}</div>}
      {props.children}
    </div>
  );
}

/** A list with no rows, inside a settings group, widget or the palette. */
export function CompactEmpty(props: { art: SpotName; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-4 text-center">
      <Spot name={props.art} size="sm" />
      <p className="text-sm text-muted-foreground">{props.children}</p>
    </div>
  );
}
