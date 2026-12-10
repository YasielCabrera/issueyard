// @vitest-environment happy-dom
// Drag to pan the board (06 "Board"): a mouse drag from empty space scrolls
// the scroller with the pointer once it passes 6 px, and swallows the click
// that ends it. Cards, buttons, scroll bars, touch, pen and other mouse
// buttons never pan.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useDragScroll } from "../../ui/screens/views/drag-scroll.js";

const clicks = vi.fn<() => void>();

function Scroller() {
  const ref = useRef<HTMLDivElement>(null);
  useDragScroll(ref, 6);
  return (
    <div
      ref={ref}
      data-testid="scroller"
      style={{ overflowX: "auto", overflowY: "auto" }}
      onClick={() => clicks()}
    >
      <div data-testid="gap">Todo</div>
      <div role="button" data-testid="card" />
      <button type="button" data-testid="button" />
    </div>
  );
}

/** Gives `el` a layout: happy-dom has none. */
function layout(
  el: HTMLElement,
  rect: { x: number; y: number; width: number; height: number },
  client = { width: rect.width, height: rect.height },
) {
  el.getBoundingClientRect = () => DOMRect.fromRect(rect);
  Object.defineProperties(el, {
    clientWidth: { configurable: true, value: client.width },
    clientHeight: { configurable: true, value: client.height },
  });
}

function setup() {
  render(<Scroller />);
  const scroller = screen.getByTestId("scroller");
  // 10 px scroll bars on the right and at the bottom.
  layout(
    scroller,
    { x: 0, y: 0, width: 1000, height: 600 },
    { width: 990, height: 590 },
  );
  for (const id of ["gap", "card", "button"])
    layout(screen.getByTestId(id), { x: 0, y: 0, width: 300, height: 200 });
  scroller.scrollLeft = 300;
  scroller.scrollTop = 200;
  return scroller;
}

const mouse = { pointerId: 1, pointerType: "mouse" };
const press = (
  target: Element,
  x: number,
  y: number,
  init: Partial<PointerEventInit> = {},
) =>
  fireEvent.pointerDown(target, {
    ...mouse,
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: y,
    ...init,
  });
const move = (x: number, y: number, buttons = 1) =>
  fireEvent.pointerMove(document, {
    ...mouse,
    buttons,
    clientX: x,
    clientY: y,
  });
const release = (x: number, y: number) =>
  fireEvent.pointerUp(document, {
    ...mouse,
    buttons: 0,
    clientX: x,
    clientY: y,
  });

function drag(target: Element, x: number, y: number) {
  press(target, 100, 50);
  move((100 + x) / 2, (50 + y) / 2);
  move(x, y);
  release(x, y);
}

const scroll = (el: HTMLElement) => [el.scrollLeft, el.scrollTop];
const nextTick = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  cleanup();
  clicks.mockClear();
});

describe("drag to pan the board", () => {
  it("scrolls both axes by the pointer's movement past 6 px", () => {
    const scroller = setup();
    press(screen.getByTestId("gap"), 100, 50);
    move(60, 30);
    expect(scroll(scroller)).toEqual([340, 220]);
    move(160, 90);
    expect(scroll(scroller)).toEqual([240, 160]);
    release(160, 90);
    move(0, 0);
    expect(scroll(scroller)).toEqual([240, 160]);
  });

  it("marks the scroller while panning and clears the text selection", () => {
    const scroller = setup();
    const gap = screen.getByTestId("gap");
    const range = document.createRange();
    range.selectNodeContents(gap);
    document.getSelection()!.addRange(range);
    press(gap, 100, 50);
    move(103, 50);
    expect(scroller.hasAttribute("data-panning")).toBe(false);
    expect(document.getSelection()!.rangeCount).toBe(1);
    move(120, 50);
    expect(scroller.hasAttribute("data-panning")).toBe(true);
    expect(document.getSelection()!.rangeCount).toBe(0);
    release(120, 50);
    expect(scroller.hasAttribute("data-panning")).toBe(false);
  });

  it("starts at the first move past 6 px", () => {
    const scroller = setup();
    press(screen.getByTestId("gap"), 100, 50);
    move(94, 50);
    expect(scroll(scroller)).toEqual([300, 200]);
    move(93, 50);
    expect(scroll(scroller)).toEqual([307, 200]);
  });

  it("keeps a scroll made by the wheel during a pan", () => {
    const scroller = setup();
    press(screen.getByTestId("gap"), 100, 50);
    move(60, 50);
    scroller.scrollLeft += 120;
    move(58, 50);
    expect(scroll(scroller)).toEqual([462, 200]);
  });

  it("stops a native drag from taking over the press", () => {
    setup();
    const gap = screen.getByTestId("gap");
    expect(fireEvent.dragStart(gap)).toBe(true);
    press(gap, 100, 50);
    expect(fireEvent.dragStart(gap)).toBe(false);
    release(100, 50);
    expect(fireEvent.dragStart(gap)).toBe(true);
  });

  it("ends the pan when the scroller unmounts", () => {
    const scroller = setup();
    press(screen.getByTestId("gap"), 100, 50);
    move(60, 30);
    cleanup();
    expect(scroller.hasAttribute("data-panning")).toBe(false);
    move(0, 0);
    expect(scroll(scroller)).toEqual([340, 220]);
  });

  it("leaves a press that moves 6 px or less a plain click", () => {
    const scroller = setup();
    const gap = screen.getByTestId("gap");
    press(gap, 100, 50);
    move(104, 54);
    release(104, 54);
    fireEvent.click(gap);
    expect(scroll(scroller)).toEqual([300, 200]);
    expect(clicks).toHaveBeenCalledOnce();
  });

  it("swallows the click that ends a pan, and only that one", async () => {
    setup();
    const gap = screen.getByTestId("gap");
    drag(gap, 40, 20);
    fireEvent.click(gap);
    expect(clicks).not.toHaveBeenCalled();
    drag(gap, 40, 20);
    await nextTick();
    fireEvent.click(gap);
    expect(clicks).toHaveBeenCalledOnce();
  });

  it("never pans from a card or a button", () => {
    const scroller = setup();
    drag(screen.getByTestId("card"), 40, 20);
    drag(screen.getByTestId("button"), 40, 20);
    expect(scroll(scroller)).toEqual([300, 200]);
  });

  it("never pans with touch, pen, or a mouse button other than the primary", () => {
    const scroller = setup();
    const gap = screen.getByTestId("gap");
    for (const init of [
      { pointerType: "touch" },
      { pointerType: "pen" },
      { button: 1, buttons: 4 },
      { button: 2, buttons: 2 },
    ]) {
      press(gap, 100, 50, init);
      move(40, 20);
      release(40, 20);
    }
    expect(scroll(scroller)).toEqual([300, 200]);
  });

  it("never pans from a press on a scroll bar", () => {
    const scroller = setup();
    for (const [x, y] of [
      [995, 50],
      [100, 595],
    ]) {
      press(scroller, x, y);
      move(x - 40, y - 20);
      release(x - 40, y - 20);
    }
    expect(scroll(scroller)).toEqual([300, 200]);
  });

  it("keeps panning through another pointer's moves and release", () => {
    const scroller = setup();
    const touch = { pointerId: 2, pointerType: "touch" };
    press(screen.getByTestId("gap"), 100, 50);
    move(60, 30);
    fireEvent.pointerMove(document, {
      ...touch,
      buttons: 1,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerUp(document, touch);
    expect(scroll(scroller)).toEqual([340, 220]);
    move(40, 30);
    expect(scroll(scroller)).toEqual([360, 220]);
  });

  it("ends a pan whose release was lost when the next press comes", () => {
    const scroller = setup();
    const gap = screen.getByTestId("gap");
    press(gap, 100, 50);
    move(60, 30);
    press(gap, 100, 50);
    expect(scroller.hasAttribute("data-panning")).toBe(false);
  });

  it("ends the pan on a move with no button pressed", () => {
    const scroller = setup();
    press(screen.getByTestId("gap"), 100, 50);
    move(60, 30);
    move(50, 30, 0);
    expect(scroller.hasAttribute("data-panning")).toBe(false);
    move(0, 0);
    expect(scroll(scroller)).toEqual([340, 220]);
  });
});
