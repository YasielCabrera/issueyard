import { describe, expect, it } from "vitest";
import { coverageGaps, discover, plan, type TestFile } from "./shards.ts";

const node = (path: string): TestFile => ({
  path,
  runner: "vitest",
  kind: "node",
});
const browser = (path: string): TestFile => ({
  path,
  runner: "playwright",
  kind: "browser",
});

describe("the CI shard split", () => {
  const files = [
    node("a.test.ts"),
    node("b.test.ts"),
    node("c.test.ts"),
    node("document-models/x/v1/tests/x.test.ts"),
    node("document-models/y/v1/tests/y.test.ts"),
    browser("tests/e2e/one.e2e.ts"),
    browser("tests/e2e/two.e2e.ts"),
  ];
  const timings = { "a.test.ts": 30, "b.test.ts": 20, "c.test.ts": 12 };

  it("runs every file in exactly one shard of its kind", () => {
    const shards = plan(files, timings, { node: 2, browser: 2 });
    expect(
      coverageGaps(
        files.map((f) => f.path),
        shards.map((s) => s.files.map((f) => f.path)),
      ),
    ).toEqual({ missing: [], extra: [], repeated: [] });
    for (const shard of shards) {
      for (const file of shard.files) {
        expect(file.kind).toBe(shard.kind);
      }
    }
  });

  it("puts the longest file first onto the least loaded shard", () => {
    const shards = plan(files, timings, { node: 2, browser: 1 });
    // a (30) and b (20) open the shards, c (12) joins b, the reducer pair (5 + 5) stays in node 1.
    expect(shards.map((s) => s.seconds)).toEqual([40, 32, 40]);
  });

  it("keeps the reducer tests together in node shard 1, with coverage", () => {
    const shards = plan(files, timings, { node: 3, browser: 1 });
    const first = shards.find((s) => s.kind === "node" && s.index === 1)!;
    expect(first.coverage).toBe(true);
    expect(first.files.map((f) => f.path)).toContain(
      "document-models/x/v1/tests/x.test.ts",
    );
    expect(first.files.map((f) => f.path)).toContain(
      "document-models/y/v1/tests/y.test.ts",
    );
    expect(shards.filter((s) => s.coverage)).toHaveLength(1);
  });

  it("fails a split that leaves a file out or runs one twice", () => {
    expect(coverageGaps(["a", "b", "c"], [["a"], ["a", "d"]])).toEqual({
      missing: ["b", "c"],
      extra: ["d"],
      repeated: ["a"],
    });
  });

  it("refuses files of a kind with no shard", () => {
    expect(() => plan(files, timings, { node: 1, browser: 0 })).toThrow(
      "no browser shard",
    );
  });

  it("finds this repository's test files, the build readers among them", () => {
    const found = discover(process.cwd());
    const kind = (path: string) => found.find((f) => f.path === path)?.kind;
    expect(kind("scripts/ci/shards.test.ts")).toBe("node");
    expect(kind("tests/tokens/one-build.test.ts")).toBe("browser");
    expect(kind("tests/e2e/theme.e2e.ts")).toBe("browser");
  });
});
