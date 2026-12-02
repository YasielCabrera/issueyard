import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import { AREAS } from "./index.js";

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

  it("parse as ICU messages", () => {
    for (const strings of Object.values(AREAS))
      for (const message of Object.values(strings))
        expect(() => new IntlMessageFormat(message, "en")).not.toThrow();
  });
});
