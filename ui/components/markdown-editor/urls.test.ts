// 14 §8: rendered Markdown links only to allowlisted schemes and relative URLs.
import { describe, expect, it } from "vitest";
import { allowedUrl } from "./urls.js";

describe("allowedUrl", () => {
  it.each([
    "https://x.dev",
    "mailto:a@b.co",
    "attachment://v1:abc",
    "issue:IY-1",
    "mention:0xb0b",
    "docs/a.md",
    "#heading",
    "//cdn.example/a.png",
  ])("allows %j", (url) => {
    expect(allowedUrl(url)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,hi",
    "vbscript:x",
  ])("refuses %j", (url) => {
    expect(allowedUrl(url)).toBe(false);
  });
});
