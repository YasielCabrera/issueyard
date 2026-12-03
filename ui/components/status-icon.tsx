import type { StatusCategory } from "../lib/index-api.js";
import { cn } from "../lib/utils.js";

/**
 * A status icon (12 §3.3): a 14 px circle in the status color, dashed for
 * BACKLOG, an outline for UNSTARTED, half filled for STARTED, filled with a
 * check for COMPLETED and with a cross for CANCELED. The color is the
 * status's own data, used as stored.
 */
export function StatusIcon(props: {
  category: StatusCategory;
  color: string;
  className?: string;
  label?: string;
}) {
  const { category } = props;
  return (
    <svg
      viewBox="0 0 14 14"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
      data-category={category}
      className={cn("size-3.5 shrink-0", props.className)}
      style={{ color: props.color }}
    >
      {category === "BACKLOG" && (
        <circle
          cx="7"
          cy="7"
          r="5.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2 1.6"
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
            d="M4.4 7.2 6.2 9 9.7 5.3"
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
            d="M4.9 4.9 9.1 9.1 M9.1 4.9 4.9 9.1"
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
