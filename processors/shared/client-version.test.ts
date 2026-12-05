import { afterEach, describe, expect, it, vi } from "vitest";
import { assertMinimumClientVersion, clientTooOld } from "./client-version.js";
import { CLIENT_VERSION } from "../../packages/agent-client/src/version.js";

const VARIABLE = "TICKET_LANDIA_MIN_CLIENT_VERSION";
const before = process.env[VARIABLE];

afterEach(() => {
  if (before === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = before;
  vi.restoreAllMocks();
});

describe("the configured minimum client version", () => {
  // AC 15-9
  it("refuses to start on a minimum that isn't a version, naming the variable and the form", () => {
    process.env[VARIABLE] = "2.0";
    expect(assertMinimumClientVersion).toThrow(
      /TICKET_LANDIA_MIN_CLIENT_VERSION="2\.0".*x\.y\.z/,
    );
  });

  // AC 15-9
  it("starts on a valid minimum or none", () => {
    process.env[VARIABLE] = "2.0.0-rc.1";
    expect(assertMinimumClientVersion).not.toThrow();
    delete process.env[VARIABLE];
    expect(assertMinimumClientVersion).not.toThrow();
  });

  // AC 15-9
  it("keeps refusing every client, and says why once, if a malformed minimum gets through", () => {
    process.env[VARIABLE] = "two";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const headers = { "x-ticket-landia-client-version": CLIENT_VERSION };
    expect(clientTooOld(headers)).toBe(true);
    expect(clientTooOld(headers)).toBe(true);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0][0]).toContain(VARIABLE);
  });
});
