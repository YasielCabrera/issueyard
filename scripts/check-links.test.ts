import { afterEach, describe, expect, it } from "vitest";
import { checkLinks, slug } from "./check-links.ts";
import { makeRepo } from "./criteria/fixture.ts";

let cleanup = () => {};
afterEach(() => {
  cleanup();
});

describe("checkLinks", () => {
  it("computes GitHub's anchors", () => {
    expect(slug("Already checked on 6.3.0-dev.17")).toBe(
      "already-checked-on-630-dev17",
    );
    expect(slug("Workspace (`ticket-landia/workspace`)")).toBe(
      "workspace-ticket-landiaworkspace",
    );
    expect(slug("3. Settings per shape")).toBe("3-settings-per-shape");
  });

  it("fails on a missing file or anchor and ignores external links and code", () => {
    const made = makeRepo({
      "docs/specs/01-a.md": [
        "# A",
        "## Same",
        "## Same",
        "[ok](#same-1) [ok](02-b.md#b) [ok](https://example.com) `[code](missing.md)`",
        "[bad](#nowhere) [bad](03-c.md) [bad](02-b.md#c)",
        "```",
        "[fenced](missing.md)",
        "```",
      ].join("\n"),
      "docs/specs/02-b.md": "# B\n",
    });
    cleanup = made.cleanup;
    expect(checkLinks(made.root, ["docs/specs"])).toEqual([
      "docs/specs/01-a.md:5: #nowhere: no heading in docs/specs/01-a.md has the anchor #nowhere",
      "docs/specs/01-a.md:5: 03-c.md: docs/specs/03-c.md doesn't exist",
      "docs/specs/01-a.md:5: 02-b.md#c: no heading in docs/specs/02-b.md has the anchor #c",
    ]);
  });
});
