import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A screen with nothing to show (12 §4.5): centered icon, line, one more
 * line and at most one button, the screen's main action. */
export function EmptyState(props: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <div className="flex h-full min-h-64 flex-col items-center justify-center gap-1 p-8 text-center">
      <Icon aria-hidden className="mb-2 size-8 text-muted-foreground" />
      <p className="text-sm font-medium">{props.title}</p>
      <p className="text-xs text-muted-foreground">{props.description}</p>
      {props.action && <div className="mt-4">{props.action}</div>}
    </div>
  );
}
