import { describe, expect, it } from "vitest";
import { CalendarDate, JSONText } from "./index.js";

describe("project scalars", () => {
  it("accepts calendar days and refuses date-times and impossible days", () => {
    const accepts = (value: string) =>
      CalendarDate.schema.safeParse(value).success;
    expect(accepts("2026-12-02")).toBe(true);
    expect(accepts("2028-02-29")).toBe(true);
    expect(accepts("2026-02-29")).toBe(false);
    expect(accepts("2026-12-02T00:00:00.000Z")).toBe(false);
    expect(accepts("")).toBe(false);
  });

  it("carries any string as JSONText, leaving parsing to the reducer", () => {
    expect(JSONText.schema.safeParse("{}").success).toBe(true);
    expect(JSONText.schema.safeParse("not json").success).toBe(true);
    expect(JSONText.schema.safeParse(1).success).toBe(false);
  });
});
