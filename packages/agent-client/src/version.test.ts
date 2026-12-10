import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateRequired } from "./pairing.js";
import {
  CLIENT_VERSION,
  MIN_CLIENT_VERSION,
  compareVersions,
} from "./version.js";

describe("client version", () => {
  // AC 15-9
  it("is the release version of the root package.json", () => {
    const root = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(CLIENT_VERSION).toBe(root.version);
  });

  // AC 10-59
  it("accepts itself: the default minimum is at or below this release", () => {
    expect(
      compareVersions(MIN_CLIENT_VERSION, CLIENT_VERSION),
    ).toBeLessThanOrEqual(0);
  });

  // AC 15-9
  it("orders versions numerically, with a prerelease below its release", () => {
    expect(compareVersions("1.9.9", "2.0.0")).toBeLessThan(0);
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
    expect(compareVersions("2.0.0-rc.1", "2.0.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0+build5", "2.0.0")).toBe(0);
  });

  // AC 15-9
  it("orders prerelease identifiers by semver precedence", () => {
    const ascending = [
      "2.0.0-alpha",
      "2.0.0-alpha.1",
      "2.0.0-alpha.beta",
      "2.0.0-beta",
      "2.0.0-beta.2",
      "2.0.0-beta.11",
      "2.0.0-rc.1",
      "2.0.0-rc.9",
      "2.0.0-rc.10",
      "2.0.0",
    ];
    for (let i = 1; i < ascending.length; i++) {
      expect(compareVersions(ascending[i - 1], ascending[i])).toBeLessThan(0);
      expect(compareVersions(ascending[i], ascending[i - 1])).toBeGreaterThan(
        0,
      );
    }
  });

  // AC 15-9
  it("refuses a version that isn't strict semver instead of reading it as 0.x", () => {
    for (const bad of ["v2.0.0", "2.0", "2", "", "abc", "2.0.0-", "01.0.0"]) {
      expect(() => compareVersions(bad, "1.0.0")).toThrow(RangeError);
      expect(() => compareVersions("1.0.0", bad)).toThrow(RangeError);
    }
    expect(compareVersions("2.0.0-rc.1+build.5", "2.0.0-rc.1")).toBe(0);
  });
});

describe("updateRequired", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (minimumClientVersion: string) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: { publicServerInfo: { minimumClientVersion } },
            }),
          ),
      ),
    );

  // AC 15-9
  it("reports update required for a minimum above this build and for one that isn't a version", async () => {
    answer("99.0.0");
    expect(await updateRequired("https://example.test")).toContain("99.0.0");
    answer("two");
    expect(await updateRequired("https://example.test")).toContain("two");
  });

  // AC 15-9
  it("reports nothing when this build meets the minimum", async () => {
    answer("1.0.0");
    expect(await updateRequired("https://example.test")).toBeUndefined();
  });
});
