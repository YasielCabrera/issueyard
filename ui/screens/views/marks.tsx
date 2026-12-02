// The status and priority marks of 12 §3.3, kept with the views until the
// lanes share one set in ui/components/. Status: a 14 px circle in the
// status color, shaped by category so it never depends on color alone.
// Priority: three bars filled by level; urgent is a square with "!".
import type { Priority, StatusCategory } from "../../lib/index-client.js";

export function StatusIcon(props: {
  category: StatusCategory;
  color: string;
  className?: string;
}) {
  const { category, color } = props;
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden
      data-category={category}
      className={props.className ?? "size-3.5 shrink-0"}
      style={{ color }}
    >
      {category === "BACKLOG" && (
        <circle
          cx="7"
          cy="7"
          r="5.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2.2 1.6"
        />
      )}
      {category === "UNSTARTED" && (
        <circle
          cx="7"
          cy="7"
          r="5.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
      {category === "STARTED" && (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path d="M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z" fill="currentColor" />
        </>
      )}
      {category === "COMPLETED" && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path
            d="M4.4 7.2 6.2 9 9.6 5.4"
            fill="none"
            stroke="var(--background)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {category === "CANCELED" && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path
            d="M5 5 9 9 M9 5 5 9"
            fill="none"
            stroke="var(--background)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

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
