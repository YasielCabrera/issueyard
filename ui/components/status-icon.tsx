// The status icon of 12 §3.3: a 14 px circle in the status color, shaped by
// category so the status never depends on color alone.
import type { StatusCategory } from "../lib/index-client.js";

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
