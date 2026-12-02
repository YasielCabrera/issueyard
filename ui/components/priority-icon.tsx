// The priority icon of 12 §3.3: three ascending bars filled by level; urgent
// is a filled rounded square with "!"; none is three faint bars.
import type { Priority } from "../lib/index-client.js";

const FILLED: Record<Priority, number> = {
  URGENT: 3,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  NONE: 0,
};
const COLOR: Record<Priority, string> = {
  URGENT: "var(--tl-priority-urgent)",
  HIGH: "var(--tl-priority-high)",
  MEDIUM: "var(--tl-priority-medium)",
  LOW: "var(--tl-priority-low)",
  NONE: "var(--tl-priority-none)",
};

export function PriorityIcon(props: {
  priority: Priority;
  className?: string;
}) {
  const { priority } = props;
  const className = props.className ?? "size-3.5 shrink-0";
  if (priority === "URGENT")
    return (
      <svg
        viewBox="0 0 14 14"
        aria-hidden
        data-priority={priority}
        className={className}
      >
        <rect x="1" y="1" width="12" height="12" rx="3" fill={COLOR.URGENT} />
        <path
          d="M7 3.8v3.9"
          stroke="var(--background)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="7" cy="10" r="0.9" fill="var(--background)" />
      </svg>
    );
  const filled = FILLED[priority];
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden
      data-priority={priority}
      className={className}
      style={{ color: COLOR[priority], opacity: priority === "NONE" ? 0.4 : 1 }}
    >
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={1.5 + i * 4}
          y={9 - i * 3}
          width="3"
          height={4 + i * 3}
          rx="0.8"
          fill="currentColor"
          opacity={priority === "NONE" || i < filled ? 1 : 0.3}
        />
      ))}
    </svg>
  );
}
