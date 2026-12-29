import { describe, expect, it } from "vitest";
import plugin, {
  assertHostedEnvironment,
  missingVariables,
} from "./hosted-guard.js";

const hosted = {
  PH_REACTOR_DATABASE_URL: "postgres://db/reactor",
  DATABASE_URL: "postgres://db/readmodel",
  ISSUEYARD_ALLOWED_ORIGINS: "https://app.example",
};

describe("the hosted start guard", () => {
  // AC 15-1
  it("lets a start through that has every required variable", () => {
    expect(() => assertHostedEnvironment(hosted)).not.toThrow();
  });

  // AC 15-1
  it.each(Object.keys(hosted))(
    "refuses a start without %s, naming it",
    (name) => {
      const env: Record<string, string | undefined> = { ...hosted };
      delete env[name];
      expect(() => assertHostedEnvironment(env)).toThrow(name);
    },
  );

  // AC 15-1
  it("names every missing variable at once, and counts a blank one as missing", () => {
    const message = (() => {
      try {
        assertHostedEnvironment({ DATABASE_URL: "  " });
      } catch (error) {
        return (error as Error).message;
      }
      return "";
    })();
    for (const name of Object.keys(hosted)) expect(message).toContain(name);
  });

  // AC 15-1
  it("opts out only on an explicit ISSUEYARD_DEV=1", () => {
    expect(missingVariables({ ISSUEYARD_DEV: "1" })).toEqual([]);
    expect(missingVariables({ ISSUEYARD_DEV: "true" })).toHaveLength(3);
  });

  // AC 15-1
  it("fails the start from its first hook", () => {
    const before = { ...process.env };
    for (const name of Object.keys(hosted)) delete process.env[name];
    delete process.env.ISSUEYARD_DEV;
    try {
      const hook = plugin.hooks?.transformServerOptions as (
        o: unknown,
      ) => unknown;
      expect(() => hook({})).toThrow("PH_REACTOR_DATABASE_URL");
      Object.assign(process.env, hosted);
      process.env.PH_USER_DATA_DIR = "/data";
      process.env.PH_ATTACHMENT_STORAGE = "filesystem";
      expect(hook({ a: 1 })).toEqual({
        a: 1,
        attachmentStoragePath: "/data/.ph/attachments",
      });
      process.env.PH_ATTACHMENT_STORAGE = "s3";
      expect(hook({ a: 1 })).toEqual({ a: 1 });
    } finally {
      process.env = before;
    }
  });
});
