// Calendar dates (05 "Dates"): `YYYY-MM-DD` with no time or time zone.

const pad = (n: number) => String(n).padStart(2, "0");
export const calendarDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const plus = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

/** The picker's shortcuts: Today, Tomorrow, Next Monday, In 2 weeks. */
export function dateShortcuts(now: Date) {
  const untilMonday = (8 - now.getDay()) % 7 || 7;
  return {
    today: calendarDay(now),
    tomorrow: calendarDay(plus(now, 1)),
    nextMonday: calendarDay(plus(now, untilMonday)),
    inTwoWeeks: calendarDay(plus(now, 14)),
  };
}

/** Overdue before today, due today, else nothing; closed tickets are never overdue. */
export function dueState(
  due: string | null | undefined,
  closed: boolean,
  now: Date,
) {
  if (!due || closed) return null;
  const today = calendarDay(now);
  if (due < today) return "overdue" as const;
  if (due === today) return "today" as const;
  return null;
}
