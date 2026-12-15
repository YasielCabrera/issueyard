import { describe, expect, it } from "vitest";
import { plainSentence, rawError } from "./errors.js";
import { syncFailure } from "./sync-failure.js";

describe("plainSentence", () => {
  it.each([
    "The folder doesn't exist.",
    "The folder is inside the app's data folder. Pick one outside it, on another disk if you can.",
    "That code expired.",
    "claude wasn't found on this computer.",
  ])("keeps %s", (reason) => expect(plainSentence(reason)).toBe(reason));

  it.each([
    "ENOSPC: no space left on device, copyfile '/a' -> '/b'",
    "The copy of read-storage/base/1 doesn't match the original.",
    "error sending request for url (https://example.com/latest.json)",
    "The bridge stopped with code 1.",
    "node: bad option",
    "Set ISSUEYARD_HOME first.",
    "Can't open connections.json.",
    "fetch failed",
    "",
  ])("puts %s under details", (reason) =>
    expect(plainSentence(reason)).toBeUndefined(),
  );
});

it("writes an error in full, once", () => {
  expect(rawError("exit 1")).toBe("exit 1");
  expect(rawError(new Error("no parent"))).toBe("no parent");
  expect(rawError({ code: "UNKNOWN", message: "HTTP 500" })).toBe(
    "UNKNOWN: HTTP 500",
  );
  expect(rawError({ code: "ENOENT", message: "ENOENT: gone" })).toBe(
    "ENOENT: gone",
  );
  expect(rawError({ code: "500", message: "" })).toBe("500");
});

describe("syncFailure", () => {
  it("says what to do about each reason github-sync stores as a sentence", () => {
    for (const reason of [
      "Reconnect needed",
      "GitHub can't be reached.",
      "The repository can't be read with this connection.",
      "Issues are disabled on this repository.",
      "GitHub refused the request.",
    ])
      expect(syncFailure(reason).raw).toBeUndefined();
    expect(syncFailure("Reconnect needed").reconnect).toBe(true);
  });

  it("keeps a status code, and any other text, as the raw error", () => {
    const answered = syncFailure("GitHub answered 502.");
    expect(answered.title).not.toContain("502");
    expect(answered.raw).toBe("GitHub answered 502.");
    const other = syncFailure("Bad credentials");
    expect(`${other.title} ${other.text}`).not.toContain("Bad credentials");
    expect(other.raw).toBe("Bad credentials");
  });
});
