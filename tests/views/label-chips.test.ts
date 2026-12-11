// How many label chips fit in a table cell before the rest fold into "+N".
import { chipsThatFit } from "../../ui/screens/views/issue-bits.js";

describe("label chips in a table cell", () => {
  it("shows every chip that fits, with no +N chip", () => {
    expect(chipsThatFit([50, 60], 30, 114)).toBe(2);
  });

  it("keeps room for the +N chip when some don't fit", () => {
    // 50 + 4 + 60 = 114 would fit alone, but 50 + 4 + 30 + 4 + 60 doesn't.
    expect(chipsThatFit([50, 60, 70], 30, 120)).toBe(1);
    expect(chipsThatFit([50, 60, 70], 30, 160)).toBe(2);
  });

  it("always shows the first chip, which then truncates", () => {
    expect(chipsThatFit([300], 30, 100)).toBe(1);
    expect(chipsThatFit([300, 20], 30, 100)).toBe(1);
    expect(chipsThatFit([], 30, 100)).toBe(0);
  });
});
