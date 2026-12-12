import { describe, expect, it } from "vitest";
import {
  HANDLE,
  handleBase,
  handleFromName,
  handleOf,
  isAddressHandle,
  memberLabel,
  uniqueHandle,
} from "./handles.js";

const ADDRESS = "0x7a7a3c91e0b2d6f45a18c0e2b97d4e5f1ac237f4";

describe("handleFromName", () => {
  it.each([
    ["Maya Okafor", "maya-okafor"],
    ["Tomás Rivera", "tomas-rivera"],
    ["  Zoë   O'Brien!! ", "zoe-o-brien"],
    ["--Ünïcode--", "unicode"],
    ["R2-D2", "r2-d2"],
    ["Ｍａｙａ", "maya"],
    ["Jürgen Großmann", "jurgen-grossmann"],
    ["Søren Østergaard", "soren-ostergaard"],
    ["Paweł Łukasz", "pawel-lukasz"],
    ["Æsa Lærke", "aesa-laerke"],
    ["Œdipe Bœuf", "oedipe-boeuf"],
    ["Đorđe", "dorde"],
    ["Þórunn", "thorunn"],
    ["Iıl", "iil"],
    ["ẞTRASSE", "sstrasse"],
  ])("%s → %s", (name, handle) => {
    expect(handleFromName(name)).toBe(handle);
  });

  it("cuts at 39 characters without a trailing dash", () => {
    const handle = handleFromName("Bartholomew Featherstonehaugh-Wiśniewski")!;
    expect(handle).toBe("bartholomew-featherstonehaugh-wisniewsk");
    expect(handle).toMatch(HANDLE);
    expect(handleFromName(`${"a".repeat(38)} b`)).toBe("a".repeat(38));
  });

  it("is null when nothing of the name is left", () => {
    for (const name of ["", "   ", "李雷", "!!!", null, undefined])
      expect(handleFromName(name)).toBeNull();
  });
});

describe("handleBase", () => {
  it("prefers the name, then the Renown username, then the address", () => {
    expect(handleBase("Maya Okafor", "maya", ADDRESS)).toBe("maya-okafor");
    expect(handleBase("李雷", "lilei", ADDRESS)).toBe("lilei");
    expect(handleBase(null, null, ADDRESS)).toBe("7a7a3c");
    expect(handleOf("Not A Handle", ADDRESS)).toBe("7a7a3c");
  });
});

describe("uniqueHandle", () => {
  it("suffixes -2, -3 while the handle is taken and stays within 39 characters", () => {
    expect(uniqueHandle("maya", [])).toBe("maya");
    expect(uniqueHandle("maya", ["maya", "maya-2"])).toBe("maya-3");
    const long = "a".repeat(39);
    expect(uniqueHandle(long, [long])).toBe(`${"a".repeat(37)}-2`);
  });

  it("drops a dash the cut leaves before the suffix", () => {
    const base = `${"a".repeat(36)}-bc`;
    expect(uniqueHandle(base, [base])).toBe(`${"a".repeat(36)}-2`);
  });
});

describe("isAddressHandle", () => {
  it("recognizes the stand-in with and without a suffix", () => {
    expect(isAddressHandle("7a7a3c", ADDRESS)).toBe(true);
    expect(isAddressHandle("7a7a3c-2", ADDRESS)).toBe(true);
    expect(isAddressHandle("7a7a3c-x", ADDRESS)).toBe(false);
    expect(isAddressHandle("7a7a3c-99", ADDRESS)).toBe(true);
    expect(isAddressHandle("maya", ADDRESS)).toBe(false);
    expect(
      isAddressHandle("7a7a3c", ADDRESS.toUpperCase().replace("0X", "0x")),
    ).toBe(true);
  });

  it("is false for a suffix uniqueHandle never adds", () => {
    for (const handle of [
      "7a7a3c-1",
      "7a7a3c-0",
      "7a7a3c-01",
      "7a7a3c-100",
      "7a7a3c-2024",
    ])
      expect(isAddressHandle(handle, ADDRESS)).toBe(false);
  });
});

describe("memberLabel", () => {
  it("is the name, else a chosen handle, else the short address", () => {
    expect(
      memberLabel({ address: ADDRESS, handle: "7a7a3c", displayName: "Maya" }),
    ).toBe("Maya");
    expect(memberLabel({ address: ADDRESS, handle: "maya" })).toBe("maya");
    for (const handle of ["7a7a3c", "7a7a3c-2"])
      expect(memberLabel({ address: ADDRESS, handle, displayName: null })).toBe(
        "0x7a7a…37f4",
      );
  });
});
