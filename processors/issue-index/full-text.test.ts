import { describe, expect, it } from "vitest";
import { tsQuery } from "./full-text.js";

describe("tsQuery", () => {
  it("prefixes words and ANDs them", () => {
    expect(tsQuery("login Redirect,")).toBe("login:* & redirect:*");
  });

  it("quotes a word with inner punctuation, so Postgres splits it as it split the index", () => {
    expect(tsQuery("SC-120")).toBe("'sc-120':*");
    expect(tsQuery("acme/api#12")).toBe("'acme/api#12':*");
    expect(tsQuery("-IY-4")).toBe("!'iy-4'");
    expect(tsQuery("o'brien")).toBe("'o''brien':*");
  });

  it("keeps quoted phrases and exclusions", () => {
    expect(tsQuery('"label sync" -draft')).toBe("(label <-> sync) & !draft");
  });

  it("answers null for text with no searchable word", () => {
    expect(tsQuery(" -- !! ")).toBeNull();
  });
});
