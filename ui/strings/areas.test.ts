import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import { driveText } from "./drive.js";
import { AREAS, t } from "./index.js";

describe("string areas", () => {
  it("define each key in one file only", () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [area, strings] of Object.entries(AREAS)) {
      for (const key of Object.keys(strings)) {
        if (seen.has(key)) twice.push(`${key} (${seen.get(key)}, ${area})`);
        seen.set(key, area);
      }
    }
    expect(twice).toEqual([]);
  });

  it("uses the shared messages in the installed editor for one or several changes", () => {
    for (const [count, expected] of [
      [1, "1 change not synced yet"],
      [2, "2 changes not synced yet"],
    ] as const) {
      expect(driveText("drive.pending.count", { count })).toBe(expected);
      expect(t("drive.pending.count", { count })).toBe(expected);
    }
  });

  it("parse as ICU messages", () => {
    for (const strings of Object.values(AREAS))
      for (const message of Object.values(strings))
        expect(() => new IntlMessageFormat(message, "en")).not.toThrow();
  });
});
