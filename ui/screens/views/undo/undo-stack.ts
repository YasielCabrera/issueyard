// The session's gestures for ⌘Z (05 "Undo"): the user's last 50, newest
// last. A gesture is every ticket edit one action in the UI dispatched. It
// is recorded when the edit is made, so ⌘Z right after it finds it; its
// `landed` promise gives the edits whose writes landed, and an Undo waits on
// it. A gesture none of whose writes landed leaves the stack.
import type { TicketEdit } from "../model/edits.js";

export type ViewGesture = {
  edits: TicketEdit[];
  landed: Promise<TicketEdit[]>;
};

const LIMIT = 50;
let gestures: ViewGesture[] = [];

/** Records a gesture; `landed` resolves with the edits that were written. */
export function pushGesture(
  edits: readonly TicketEdit[],
  landed: Promise<TicketEdit[]> = Promise.resolve([...edits]),
): ViewGesture | undefined {
  if (edits.length === 0) return undefined;
  const gesture = { edits: [...edits], landed };
  gestures = [...gestures, gesture].slice(-LIMIT);
  return gesture;
}

/** Keeps only the edits that landed, or drops the gesture when none did. */
export function settleGesture(gesture: ViewGesture, done: TicketEdit[]) {
  if (done.length === 0) gestures = gestures.filter((g) => g !== gesture);
  else gesture.edits = done;
}

/** Takes the newest gesture off the stack. */
export function popGesture(): ViewGesture | undefined {
  const last = gestures.at(-1);
  gestures = gestures.slice(0, -1);
  return last;
}

/** Drops a gesture undone from its toast, so ⌘Z doesn't try it again. */
export function forgetGesture(edits: readonly TicketEdit[]) {
  gestures = gestures.filter((g) => !g.edits.includes(edits[0]));
}

export const gestureCount = () => gestures.length;

export function clearGestures() {
  gestures = [];
}
