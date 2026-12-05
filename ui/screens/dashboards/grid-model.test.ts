import { describe, expect, it } from "vitest";
import {
  compact,
  moveTo,
  narrowLayout,
  resizeTo,
  spotAtBottom,
  type Box,
} from "./grid-model.js";

const box = (id: string, x: number, y: number, w = 3, h = 3): Box => ({
  id,
  x,
  y,
  w,
  h,
});
const at = (boxes: Box[], id: string) => {
  const found = boxes.find((b) => b.id === id)!;
  return [found.x, found.y];
};

describe("compact", () => {
  it("pulls a box up until it rests on the top edge or another box", () => {
    const boxes = compact([box("a", 0, 5), box("b", 0, 9), box("c", 6, 7)]);
    expect(at(boxes, "a")).toEqual([0, 0]);
    expect(at(boxes, "b")).toEqual([0, 3]);
    expect(at(boxes, "c")).toEqual([6, 0]);
  });

  it("leaves pinned boxes where they are and settles the rest around them", () => {
    const boxes = compact([box("a", 0, 6), box("b", 0, 12)], new Set(["a"]));
    expect(at(boxes, "a")).toEqual([0, 6]);
    expect(at(boxes, "b")).toEqual([0, 9]);
  });

  it("returns the boxes in the order it was given them", () => {
    expect(compact([box("b", 0, 3), box("a", 0, 0)]).map((b) => b.id)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("moveTo", () => {
  it("pushes the boxes it lands on down and compacts the gap it leaves", () => {
    const boxes = moveTo(
      [box("a", 0, 0), box("b", 0, 3), box("c", 0, 6)],
      "c",
      0,
      0,
    );
    expect(at(boxes, "c")).toEqual([0, 0]);
    expect(at(boxes, "a")).toEqual([0, 3]);
    expect(at(boxes, "b")).toEqual([0, 6]);
  });

  it("keeps a box inside the 12 columns and below the top", () => {
    const boxes = moveTo([box("a", 0, 0, 4)], "a", 20, -3);
    expect(at(boxes, "a")).toEqual([8, 0]);
  });
});

describe("resizeTo", () => {
  it("enforces the minimum width and the type's minimum height", () => {
    const [a] = resizeTo([box("a", 0, 0)], "a", 1, 1, 4);
    expect([a.w, a.h]).toEqual([2, 4]);
  });

  it("stops at the right edge and pushes what it grows into", () => {
    const boxes = resizeTo([box("a", 6, 0), box("b", 6, 3)], "a", 20, 5);
    expect(boxes.find((b) => b.id === "a")!.w).toBe(6);
    expect(at(boxes, "b")).toEqual([6, 5]);
  });
});

describe("spotAtBottom and narrowLayout", () => {
  it("puts a new box under everything", () => {
    expect(spotAtBottom([box("a", 0, 0), box("b", 6, 4, 3, 5)])).toEqual({
      x: 0,
      y: 9,
    });
    expect(spotAtBottom([])).toEqual({ x: 0, y: 0 });
  });

  it("stacks into two columns: narrow boxes side by side, wide ones across", () => {
    const boxes = narrowLayout([
      box("a", 0, 0, 3, 3),
      box("b", 3, 0, 3, 3),
      box("c", 0, 3, 6, 4),
    ]);
    expect(boxes.map((b) => [b.id, b.x, b.y, b.w])).toEqual([
      ["a", 0, 0, 1],
      ["b", 1, 0, 1],
      ["c", 0, 3, 2],
    ]);
  });
});
