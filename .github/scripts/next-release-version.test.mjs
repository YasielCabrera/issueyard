import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { nextReleaseVersion } from "./next-release-version.mjs";

const release = (tagName, isDraft = false) => ({ tagName, isDraft });
const next = (releases, packageVersion = "1.0.0") =>
  nextReleaseVersion({ releases, packageVersion });

test("the workflow's command line reads the releases on stdin and the package version as its argument", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("next-release-version.mjs", import.meta.url)),
      "1.0.0",
    ],
    {
      input: JSON.stringify([release("v1.0.4"), release("v1.0.0")]),
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "1.0.5\n");
});

test("the first release is the package.json version", () => {
  assert.equal(next([]), "1.0.0");
});

test("bumps the patch of the highest release", () => {
  assert.equal(next([release("v1.0.0"), release("v1.0.1")]), "1.0.2");
});

test("sorts numerically, not lexically", () => {
  assert.equal(next([release("v1.0.9"), release("v1.0.10")]), "1.0.11");
  assert.equal(
    next([release("v1.9.20"), release("v1.10.2"), release("v1.10.1")]),
    "1.10.3",
  );
});

test("a package.json version above every release is the next release", () => {
  assert.equal(next([release("v1.0.7")], "1.1.0"), "1.1.0");
  assert.equal(next([release("v1.4.2")], "2.0.0"), "2.0.0");
});

test("a package.json version at or below the highest release bumps that release", () => {
  assert.equal(next([release("v1.1.0")], "1.1.0"), "1.1.1");
  assert.equal(next([release("v1.4.2")], "1.0.0"), "1.4.3");
});

test("ignores drafts and tags that aren't vX.Y.Z", () => {
  assert.equal(
    next([
      release("v1.0.1"),
      release("v1.0.5", true),
      release("desktop-preview"),
      release("v1.0.3-nightly"),
      release("1.0.3"),
    ]),
    "1.0.2",
  );
  assert.equal(
    next([release("v1.2.0", true), release("v1.2.0-beta.1")]),
    "1.0.0",
  );
});

test("refuses a package.json version that isn't X.Y.Z", () => {
  assert.throws(() => next([], "1.0.0-beta.1"), /not X\.Y\.Z/);
  assert.throws(() => nextReleaseVersion({ releases: [] }), /not X\.Y\.Z/);
});
