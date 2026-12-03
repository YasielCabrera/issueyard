// The open view's part of the new-ticket prefill (05 "Prefill" steps 2 and
// 3): the view publishes how its filters, and the column or group a `+` was
// clicked in, fill the dialog. The dialog's host asks it on every open, so
// "New ticket" from the header, `N` and the palette prefill the same way.
import type { NewTicketPrefill } from "./new-ticket-dialog.js";

/** The prefill for a dialog opened in the group `groupKey`, or outside any group. */
export type PrefillSource = (groupKey: string | null) => NewTicketPrefill;

let current: PrefillSource | null = null;

/** Publishes the open view's prefill; null when the view closes. */
export function publishPrefillSource(source: PrefillSource | null) {
  current = source;
}

/** The open view's prefill for `groupKey`; empty outside a view. */
export const viewPrefill = (groupKey: string | null): NewTicketPrefill =>
  current?.(groupKey) ?? {};

/** `prefill` without the keys it leaves undefined, so a spread doesn't erase earlier sources. */
export function defined(prefill: NewTicketPrefill): NewTicketPrefill {
  return Object.fromEntries(
    Object.entries(prefill).filter(([, value]) => value !== undefined),
  );
}
