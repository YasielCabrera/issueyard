import { describe, expect, it } from "vitest";
// AC 12-3: the token pairs of 12 §8 criterion 3 meet the APCA targets of
// 12 §1 in both themes.
import type { Declarations } from "./css.js";
import { declarationsOf, read } from "./css.js";
import type { Rgb } from "./color.js";
import { apca, toSrgb } from "./color.js";

function theme(dark: boolean): Declarations {
  const tokens: Declarations = new Map();
  for (const file of ["style.css", "ui/style.css"]) {
    const css = read(file);
    for (const [k, v] of declarationsOf(css, ":root")) {
      tokens.set(k, v);
    }
    if (dark) {
      for (const [k, v] of declarationsOf(css, ":root.dark")) {
        tokens.set(k, v);
      }
    }
  }
  return tokens;
}

/** The token behind a Tailwind color name: ours are --tl-*, Connect's aren't. */
const token = (name: string, tokens: Declarations) =>
  tokens.has(`--tl-${name}`) ? `--tl-${name}` : `--${name}`;

// Body text 75, small state text 60, non-text UI 30 (12 §1).
const pairs: [string[], string[], number][] = [
  [
    ["foreground", "muted-foreground"],
    ["background", "card", "popover", "sidebar", "kanban-card"],
    75,
  ],
  [["primary-foreground"], ["primary"], 75],
  [["destructive-text"], ["background", "card", "kanban-card", "overdue"], 60],
  [["warning"], ["background"], 60],
  [["ring"], ["background", "card"], 30],
  [
    ["health-on-track", "health-at-risk", "health-off-track"],
    ["background", "card"],
    30,
  ],
];

const cases = (["light", "dark"] as const).flatMap((name) => {
  const tokens = theme(name === "dark");
  const rgb = (color: string): Rgb =>
    toSrgb(`var(${token(color, tokens)})`, tokens);
  return pairs.flatMap(([texts, backgrounds, target]) =>
    texts.flatMap((text) =>
      backgrounds.map((background) => ({
        name: `${name}: ${text} on ${background}`,
        lc: Math.abs(apca(rgb(text), rgb(background))),
        target,
      })),
    ),
  );
});

describe("APCA (12 §1)", () => {
  it("matches the reference values of the APCA formula", () => {
    expect(apca([0, 0, 0], [1, 1, 1])).toBeCloseTo(106.04, 1);
    expect(apca([0x88 / 255, 0x88 / 255, 0x88 / 255], [1, 1, 1])).toBeCloseTo(
      63.06,
      1,
    );
    expect(apca([1, 1, 1], [0, 0, 0])).toBeCloseTo(-107.88, 1);
  });

  it.each(cases)("$name reaches Lc $target", ({ lc, target }) => {
    expect(lc).toBeGreaterThanOrEqual(target);
  });
});
