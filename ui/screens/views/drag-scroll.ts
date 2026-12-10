// Drag to pan the board (06 "Board"): a mouse press on empty space that
// moves past the drag distance scrolls the board with the pointer. Native
// listeners and no React state, so a pan never re-renders the board.
import { useEffect, type RefObject } from "react";

/** Presses on these keep their own behavior: a card drag, a click. */
const INTERACTIVE =
  'button, a, input, textarea, select, [role="button"], [contenteditable]:not([contenteditable="false"])';

/**
 * Pans `ref`'s element once a press on its empty space has moved more than
 * `distance` px. The element carries `data-panning` during a pan. Style the
 * grabbing cursor on its descendants too: buttons set their own cursor.
 */
export function useDragScroll(
  ref: RefObject<HTMLElement | null>,
  distance: number,
) {
  useEffect(() => {
    const el = ref.current;
    return el ? dragScroll(el, distance) : undefined;
  }, [ref, distance]);
}

/**
 * Whether the press hit `target`'s own scroll bar, which lies outside its
 * padding box, on either side. Chromium sends the page no pointermoves while
 * a thumb drags; this covers an engine that does.
 */
function onScrollBar(target: Element, event: PointerEvent) {
  const { overflowX, overflowY } = getComputedStyle(target);
  if (!/auto|scroll/.test(overflowX + overflowY)) return false;
  const rect = target.getBoundingClientRect();
  const x = event.clientX - rect.left - target.clientLeft;
  const y = event.clientY - rect.top - target.clientTop;
  return x < 0 || y < 0 || x >= target.clientWidth || y >= target.clientHeight;
}

function dragScroll(el: HTMLElement, distance: number) {
  const doc = el.ownerDocument;
  /** The pointer's last position: the press until the pan is active. */
  let pan: {
    pointerId: number;
    x: number;
    y: number;
    active: boolean;
  } | null = null;

  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  // A header avatar or selected text would start a native drag, which
  // cancels the pointer.
  const noNativeDrag = (event: DragEvent) => event.preventDefault();

  function end() {
    if (!pan) return;
    const { pointerId, active } = pan;
    pan = null;
    doc.removeEventListener("pointermove", move);
    doc.removeEventListener("pointerup", release);
    doc.removeEventListener("pointercancel", release);
    doc.removeEventListener("dragstart", noNativeDrag);
    if (!active) return;
    el.removeAttribute("data-panning");
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    // The release that ends a pan is not a click.
    doc.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() =>
      doc.removeEventListener("click", swallow, { capture: true }),
    );
  }

  function release(event: PointerEvent) {
    if (event.pointerId === pan?.pointerId) end();
  }

  function move(event: PointerEvent) {
    if (!pan || event.pointerId !== pan.pointerId) return;
    // No button is down: the pointerup never arrived.
    if ((event.buttons & 1) === 0) {
      end();
      return;
    }
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!pan.active) {
      if (Math.hypot(dx, dy) <= distance) return;
      pan.active = true;
      el.setPointerCapture(pan.pointerId);
      el.setAttribute("data-panning", "");
      doc.getSelection()?.removeAllRanges();
    }
    // By the move since the last one, so a wheel scroll during a pan is kept.
    el.scrollLeft -= dx;
    el.scrollTop -= dy;
    pan.x = event.clientX;
    pan.y = event.clientY;
  }

  function down(event: PointerEvent) {
    const { target } = event;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (!(target instanceof Element)) return;
    if (target.closest(INTERACTIVE) || onScrollBar(target, event)) return;
    end();
    pan = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      active: false,
    };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", release);
    doc.addEventListener("pointercancel", release);
    doc.addEventListener("dragstart", noNativeDrag);
  }

  el.addEventListener("pointerdown", down);
  return () => {
    el.removeEventListener("pointerdown", down);
    end();
    doc.removeEventListener("click", swallow, { capture: true });
  };
}
