import { describe, expect, it } from "vitest";
// 17 "UI strings": keyed ICU messages and one module for dates.
import {
  formatDate,
  formatRange,
  formatRelative,
  t,
} from "../../ui/strings/index.js";

const now = new Date(2026, 11, 1, 12, 0);

describe("t()", () => {
  it("fills ICU arguments", () => {
    expect(t("app.version", { version: "1.0.0" })).toBe("ticket-landia 1.0.0");
    expect(t("header.searchShortcut", { mod: "⌘" })).toBe("⌘ K");
  });
});

describe("dates", () => {
  it("reads a calendar date as that day, in any time zone", () => {
    expect(formatDate("2026-12-04", now, "en-US")).toBe("Dec 4");
    expect(formatDate("2027-01-03", now, "en-US")).toBe("Jan 3, 2027");
  });

  it("formats ranges", () => {
    // Intl puts thin spaces around the dash.
    const range = (start: string, end: string) =>
      formatRange(start, end, now, "en-US").replaceAll("\u2009", " ");
    expect(range("2026-12-04", "2026-12-18")).toBe("Dec 4 – 18");
    expect(range("2026-12-28", "2027-01-03")).toBe(
      "Dec 28, 2026 – Jan 3, 2027",
    );
  });

  it("formats relative times in the largest whole unit", () => {
    expect(formatRelative(new Date(2026, 11, 1, 10, 0), now, "en-US")).toBe(
      "2h ago",
    );
    expect(formatRelative(new Date(2026, 11, 4, 12, 0), now, "en-US")).toBe(
      "in 3d",
    );
    expect(formatRelative(now, now, "en-US")).toBe("now");
  });
});
