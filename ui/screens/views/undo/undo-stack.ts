// The session's gestures for ⌘Z (05 "Undo"): the user's last 50, newest
// last. A gesture is every ticket edit one action in the UI dispatched.
import type { TicketEdit } from "../model/edits.js";

const LIMIT = 50;
let gestures: TicketEdit[][] = [];

export function pushGesture(edits: readonly TicketEdit[]) {
  if (edits.length === 0) return;
  gestures = [...gestures, [...edits]].slice(-LIMIT);
}

/** Takes the newest gesture off the stack. */
export function popGesture(): TicketEdit[] | undefined {
  const last = gestures.at(-1);
  gestures = gestures.slice(0, -1);
  return last;
}

/** Drops a gesture undone from its toast, so ⌘Z doesn't try it again. */
export function forgetGesture(edits: readonly TicketEdit[]) {
  gestures = gestures.filter((g) => g[0] !== edits[0]);
}

export const gestureCount = () => gestures.length;

export function clearGestures() {
  gestures = [];
}
