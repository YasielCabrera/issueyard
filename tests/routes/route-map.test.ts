import { expect, describe, it } from "vitest";
// 12 §6.1: a static route segment beside `$workspace` or `$projectKey` is a
// name no workspace or project may take, so each one must be reserved.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  PROJECT_KEY,
  RESERVED_PROJECT_KEYS,
  RESERVED_WORKSPACE_SLUGS,
  WORKSPACE_SLUG,
} from "../../ui/lib/reserved-names.js";

const routes = join(import.meta.dirname, "../../ui/routes");

/** The static first segments of the route files in `dir`. */
function staticSegments(dir: string) {
  return readdirSync(join(routes, dir), { withFileTypes: true })
    .map((entry) => entry.name.replace(/\.tsx?$/, ""))
    .filter(
      (name) =>
        !/^[-_$.]|^index$|^tsconfig/.test(name) && !name.startsWith("("),
    );
}

// Connect's own root segments sit beside ours: /d and /settings.
const CONNECT_SEGMENTS = ["d", "settings"];

describe("reserved names (12 §6.1)", () => {
  it("reserves every root segment a workspace slug could match", () => {
    const segments = [
      ...staticSegments("."),
      ...staticSegments("_app"),
      ...CONNECT_SEGMENTS,
    ];
    expect(segments).toContain("onboarding");
    for (const segment of segments.filter((s) => WORKSPACE_SLUG.test(s))) {
      expect(RESERVED_WORKSPACE_SLUGS, segment).toContain(segment);
    }
  });

  it("reserves every workspace segment a project key could match", () => {
    const segments = staticSegments("_app/$workspace").map((s) =>
      s.toUpperCase(),
    );
    expect(segments).toContain("MY");
    for (const segment of segments.filter((s) => PROJECT_KEY.test(s))) {
      expect(RESERVED_PROJECT_KEYS, segment).toContain(segment);
    }
  });

  it("keeps the lists themselves valid names, so each one can collide", () => {
    for (const slug of RESERVED_WORKSPACE_SLUGS.filter((s) => s.length > 1)) {
      expect(slug).toMatch(WORKSPACE_SLUG);
    }
    for (const key of RESERVED_PROJECT_KEYS) {
      expect(key).toMatch(PROJECT_KEY);
    }
  });
});
