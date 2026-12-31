import { dayIn } from "../../../packages/filters/src/index.js";

/** The viewer's calendar date and time zone: what a widget query carries (18 `WidgetQuery`). */
export const viewerTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;

export const viewerToday = () => dayIn(new Date(), viewerTimeZone());
