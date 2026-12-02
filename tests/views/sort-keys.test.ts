import {
  keyBetween,
  keysBetween,
} from "../../ui/screens/views/model/sort-keys.js";

const valid = (key: string) => /^[0-9A-Za-z]{1,64}$/.test(key);

describe("sort keys", () => {
  it("generates base-62 keys between neighbours, also around keys that aren't fractional indexes", () => {
    for (const [a, b] of [
      [null, null],
      [null, "a0"],
      ["a0", "a1"],
      ["a0", null],
      ["m", "n"],
      ["zzz", null],
      [null, "0001"],
    ] as const) {
      const key = keyBetween(a, b);
      expect(valid(key)).toBe(true);
      if (a !== null) expect(key > a).toBe(true);
      if (b !== null) expect(key < b).toBe(true);
    }
  });

  it("spaces several keys in order", () => {
    const keys = keysBetween("a0", "a1", 3);
    expect(keys).toHaveLength(3);
    expect([...keys].sort()).toEqual(keys);
    expect(keys[0]! > "a0" && keys[2]! < "a1").toBe(true);
  });
});
