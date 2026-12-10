import { beforeEach, describe, expect, it } from "vitest";
import { consumeWrite, resetRates } from "./rate.js";

describe("the writes bucket", () => {
  beforeEach(() => resetRates());

  // AC 10-57
  it("takes a call's writes all or none, and says when enough are free", () => {
    const start = 1_000_000;
    expect(consumeWrite("key", start, 25).ok).toBe(true);
    expect(consumeWrite("key", start + 10_000, 25).ok).toBe(true);
    // 50 taken: 11 don't fit and take nothing, 10 do.
    expect(consumeWrite("key", start + 20_000, 11)).toEqual({
      ok: false,
      retryAfter: 40,
    });
    expect(consumeWrite("key", start + 20_000, 10).ok).toBe(true);
    // Full: one write waits for the first 25 to leave the window.
    expect(consumeWrite("key", start + 30_000)).toEqual({
      ok: false,
      retryAfter: 30,
    });
    // 25 fit once the first call leaves it, 26 once the second does.
    expect(consumeWrite("key", start + 30_000, 25)).toEqual({
      ok: false,
      retryAfter: 30,
    });
    expect(consumeWrite("key", start + 30_000, 26)).toEqual({
      ok: false,
      retryAfter: 40,
    });
  });
});
