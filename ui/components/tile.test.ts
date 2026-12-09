import { describe, expect, it } from "vitest";
import { textOn } from "./tile.js";

describe("textOn", () => {
  it("puts white on dark colors and black on light ones, in both hex forms", () => {
    expect(textOn("#1d4ed8")).toBe("#fff");
    expect(textOn("#000")).toBe("#fff");
    expect(textOn("#facc15")).toBe("#000");
    expect(textOn("#fff")).toBe("#000");
  });
});
