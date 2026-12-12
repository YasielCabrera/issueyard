import { describe, expect, it } from "vitest";
import { DISPLAY_NAME_MAX, displayNameOf } from "./display-name.js";

describe("displayNameOf", () => {
  it("trims a valid name", () => {
    expect(displayNameOf("  Maya Okafor ")).toBe("Maya Okafor");
    expect(displayNameOf("李雷")).toBe("李雷");
  });

  it("keeps an emoji ZWJ sequence", () => {
    expect(displayNameOf("Maya 👩‍💻")).toBe("Maya 👩‍💻");
    expect(displayNameOf("👨‍👩‍👧‍👦")).toBe("👨‍👩‍👧‍👦");
  });

  it("counts code points, not UTF-16 units", () => {
    expect(displayNameOf("😀".repeat(DISPLAY_NAME_MAX))).toBe(
      "😀".repeat(DISPLAY_NAME_MAX),
    );
    expect(displayNameOf("😀".repeat(DISPLAY_NAME_MAX + 1))).toBeNull();
    expect(displayNameOf("x".repeat(DISPLAY_NAME_MAX))).toHaveLength(60);
    expect(displayNameOf("x".repeat(DISPLAY_NAME_MAX + 1))).toBeNull();
  });

  /** The characters of `codes`, so the test spells invisible ones out. */
  const chars = (...codes: number[]) => String.fromCodePoint(...codes);

  it("refuses an empty or blank name", () => {
    for (const name of ["", "   ", chars(0x3000)])
      expect(displayNameOf(name)).toBeNull();
  });

  it("refuses a name of only invisible format characters", () => {
    for (const name of [
      chars(0x200b),
      chars(0x200d),
      chars(0x2060, 0x20, 0xfeff),
      chars(0xad),
    ])
      expect(displayNameOf(name)).toBeNull();
  });

  it("refuses control characters inside the name, newlines included", () => {
    for (const name of [
      "Maya\nOkafor",
      "Maya\tO",
      `Maya${chars(0)}`,
      `a${chars(0x7f)}b`,
    ])
      expect(displayNameOf(name)).toBeNull();
  });

  it("refuses bidi embedding, override and isolate controls", () => {
    for (const code of [
      0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    ])
      expect(displayNameOf(`Maya${String.fromCodePoint(code)}x`)).toBeNull();
  });
});
