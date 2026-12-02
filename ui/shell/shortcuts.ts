// Keyboard shortcuts of 06 "Keyboard shortcuts". One window listener calls
// the registered handlers, newest first; a handler that returns true takes
// the key and the listener calls preventDefault. Nothing handles ⌘N, ⌘T or
// ⌘W, so those always reach the browser.

export type ShortcutHandler = (event: KeyboardEvent) => boolean;

const handlers: ShortcutHandler[] = [];
let listening = false;

function listener(event: KeyboardEvent) {
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i](event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
}

/** Registers a handler; returns the function that removes it. */
export function onShortcut(handler: ShortcutHandler): () => void {
  handlers.push(handler);
  if (!listening && typeof window !== "undefined") {
    window.addEventListener("keydown", listener);
    listening = true;
  }
  return () => {
    const index = handlers.indexOf(handler);
    if (index !== -1) handlers.splice(index, 1);
  };
}

/** Focus is in a field where typing goes: an input, text area, select or editor. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target.closest(
      "input, textarea, select, [contenteditable=''], [contenteditable='true']",
    )
  )
    return true;
  return false;
}

/** A menu, popover or dialog is open (06: single keys don't fire then). */
export function overlayOpen(): boolean {
  if (typeof document === "undefined") return false;
  return !!document.querySelector(
    "[role='dialog'][data-state='open'], [role='menu'][data-state='open'], [data-slot='popover-content'][data-state='open']",
  );
}

/** Where a single-key shortcut may fire: outside fields, with no overlay open. */
export const isSingleKeyTarget = (target: EventTarget | null) =>
  !isTypingTarget(target) && !overlayOpen();

/** `⌘` on macOS, `Ctrl` elsewhere. */
export const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const isMod = (event: KeyboardEvent) =>
  isMac() ? event.metaKey : event.ctrlKey;
