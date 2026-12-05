/** The viewer's calendar date and time zone: what a widget query carries (18 `WidgetQuery`). */
export const viewerTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;

export function viewerToday(now = new Date(), timeZone = viewerTimeZone()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
