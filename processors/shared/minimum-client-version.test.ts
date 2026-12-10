// The default minimum is the hand-raised MIN_CLIENT_VERSION, not the build's
// own version, so a patch release locks no one out (15 "Upgrades and version
// skew").
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_VERSION,
  MIN_CLIENT_VERSION,
} from "../../packages/agent-client/src/version.js";
import { clientTooOld, minimumClientVersion } from "./client-version.js";
import type * as Version from "../../packages/agent-client/src/version.js";

// A build stamped two patches above the minimum.
vi.mock("../../packages/agent-client/src/version.js", async (original) => {
  const real = await original<typeof Version>();
  const [major, minor, patch] = real.MIN_CLIENT_VERSION.split(".").map(Number);
  return { ...real, CLIENT_VERSION: `${major}.${minor}.${patch + 2}` };
});

const VARIABLE = "ISSUEYARD_MIN_CLIENT_VERSION";
const before = process.env[VARIABLE];

afterEach(() => {
  if (before === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = before;
});

const from = (version: string) => ({ "x-issueyard-client-version": version });

describe("the default minimum client version", () => {
  // AC 10-59
  it("is MIN_CLIENT_VERSION, not this build's version, so an older patch still writes", () => {
    delete process.env[VARIABLE];
    expect(minimumClientVersion()).toBe(MIN_CLIENT_VERSION);
    expect(clientTooOld(from(MIN_CLIENT_VERSION))).toBe(false);
    expect(clientTooOld(from("1.0.4"))).toBe(true);
  });

  // AC 10-59
  it("gives way to ISSUEYARD_MIN_CLIENT_VERSION", () => {
    process.env[VARIABLE] = CLIENT_VERSION;
    expect(minimumClientVersion()).toBe(CLIENT_VERSION);
    expect(clientTooOld(from(MIN_CLIENT_VERSION))).toBe(true);
    process.env[VARIABLE] = "1.0.0";
    expect(clientTooOld(from("1.0.0"))).toBe(false);
  });
});
