import { it, expect } from "vitest";
import {
  driveCandidates,
  drivePath,
  loadedDrivePath,
  organizationPath,
} from "./organization-route.js";
const a = { slug: "south", driveId: "one" },
  b = { slug: "south", driveId: "two" },
  c = { slug: "one", driveId: "three" };
it("distinguishes a duplicate slug, an ID used as a slug, and a missing drive", () => {
  for (const registry of [
    [a, b, c],
    [c, b, a],
  ]) {
    const drives = registry.map((m) => ({
      header: { id: m.driveId, slug: m.slug },
    }));
    expect(organizationPath(a, registry)).toBe("~one");
    expect(organizationPath(c, registry)).toBe("~three");
    expect(driveCandidates("south", drives).sort()).toEqual(["one", "two"]);
    expect(driveCandidates("one", drives).sort()).toEqual(["one", "three"]);
    expect(driveCandidates(drivePath("one"), drives)).toEqual(["one"]);
    expect(driveCandidates("~absent", drives)).toEqual([]);
  }
  expect(organizationPath(a, [a])).toBe("south");
});

it("redirects drive links to the existing desktop path only when the drive slug is unique", () => {
  const drives = [{ header: { id: "one", slug: "south" } }];
  expect(loadedDrivePath("one", [a], drives)).toBe("south");
  expect(loadedDrivePath("one", [a, b], drives)).toBe("~one");
  expect(loadedDrivePath("two", [b], drives)).toBe("~two");
  expect(
    loadedDrivePath("one", [a], [...drives, { header: { id: "south" } }]),
  ).toBe("~one");
});
