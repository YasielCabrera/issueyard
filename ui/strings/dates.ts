// Dates and relative times in the viewer's locale (17 "UI strings"). A
// calendar date (`startDate`, `dueDate`) is `YYYY-MM-DD` with no time or time
// zone, so it is read as that day in the viewer's time zone.

export type DateInput = Date | string;

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function viewerLocale(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.language;
}

function toDate(value: DateInput): Date {
  if (value instanceof Date) {
    return value;
  }
  const day = CALENDAR_DATE.exec(value);
  if (day) {
    return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  }
  return new Date(value);
}

function dayFormat(showYear: boolean, locale?: string) {
  return new Intl.DateTimeFormat(locale ?? viewerLocale(), {
    month: "short",
    day: "numeric",
    year: showYear ? "numeric" : undefined,
  });
}

/** "Dec 4", or "Dec 4, 2027" outside the current year. */
export function formatDate(
  value: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const date = toDate(value);
  return dayFormat(date.getFullYear() !== now.getFullYear(), locale).format(
    date,
  );
}

/** "Dec 4 – 18", "Dec 28, 2026 – Jan 3, 2027". */
export function formatRange(
  start: DateInput,
  end: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const from = toDate(start);
  const to = toDate(end);
  const showYear =
    from.getFullYear() !== to.getFullYear() ||
    from.getFullYear() !== now.getFullYear();
  return dayFormat(showYear, locale).formatRange(from, to);
}

const UNITS = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const;

/** "2h ago", "in 3d", "now": the largest whole unit between `value` and `now`. */
export function formatRelative(
  value: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const seconds = Math.round((toDate(value).getTime() - now.getTime()) / 1000);
  const format = new Intl.RelativeTimeFormat(locale ?? viewerLocale(), {
    numeric: "auto",
    style: "narrow",
  });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size || unit === "second") {
      return format.format(Math.trunc(seconds / size), unit);
    }
  }
  return format.format(0, "second");
}
