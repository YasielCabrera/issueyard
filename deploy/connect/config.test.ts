import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  homeJson,
  mergeConfig,
  mergedConfig,
  parseOverride,
  securityHeaders,
} from "./config.ts";

const built = JSON.stringify({
  connect: {
    app: { logLevel: "info", basePath: "/", offline: true },
    renown: { url: "https://www.renown.id", chainId: 1 },
    drives: { defaultDrives: [{ url: "a" }] },
  },
});

describe("the Connect image's config merge", () => {
  // AC 15-5
  it("lets a concrete value win, falsy ones included, and keeps the built value for a null or missing key", () => {
    const merged = mergedConfig(built, {
      PH_CONNECT_CONFIG_JSON: JSON.stringify({
        connect: {
          app: { logLevel: "", offline: false, basePath: "/x" },
          renown: { url: "https://renown.example", chainId: null },
          drives: { defaultDrives: [] },
        },
      }),
    }) as { connect: Record<string, Record<string, unknown>> };
    expect(merged.connect.renown).toEqual({
      url: "https://renown.example",
      chainId: 1,
    });
    expect(merged.connect.app).toEqual({
      logLevel: "",
      offline: false,
      basePath: "/",
    });
    expect(merged.connect.drives).toEqual({ defaultDrives: [] });
  });

  it("stops on JSON that is invalid or not an object", () => {
    expect(() => parseOverride("{")).toThrow(/not valid JSON/);
    expect(() => parseOverride("[1]")).toThrow(/JSON object/);
    expect(parseOverride(undefined)).toEqual({});
  });

  it("merges nested objects key by key", () => {
    expect(mergeConfig({ a: { b: 1, c: 2 } }, { a: { b: 3 } })).toEqual({
      a: { b: 3, c: 2 },
    });
  });

  // AC 15-5
  it("writes home.json from the Switchboard's origin, and none without it", () => {
    expect(
      homeJson({ ISSUEYARD_HOME_URL: "https://home.example/path" }),
    ).toEqual({
      homeUrl: "https://home.example",
    });
    expect(homeJson({})).toBeNull();
    expect(
      homeJson({
        ISSUEYARD_HOME_URL: "https://home.example/",
        ISSUEYARD_HOME_APP_KEY: " did:key:owner ",
      }),
    ).toEqual({
      homeUrl: "https://home.example",
      appKey: "did:key:owner",
    });
    for (const unsafe of [
      "https://user:password@home.example",
      "http://insecure.example",
      "file:///private/data",
    ]) {
      expect(() => homeJson({ ISSUEYARD_HOME_URL: unsafe })).toThrow(/HTTPS/);
    }
  });

  it("allows the home Switchboard and Renown in connect-src and forbids framing", () => {
    const headers = securityHeaders(
      { connect: { renown: { url: "https://renown.example" } } },
      {
        ISSUEYARD_HOME_URL: "https://home.example",
        ISSUEYARD_CSP_CONNECT_SRC: "https://bucket.example",
      },
    );
    const csp = headers["content-security-policy"];
    expect(csp).toContain(
      "connect-src 'self' https://home.example wss://home.example https://renown.example wss://renown.example https://bucket.example",
    );
    expect(csp).toContain("frame-ancestors 'none'");
  });
});

describe("the desktop build", () => {
  // AC 15-5
  it("has no source that writes a home.json", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    for (const host of ["hosts/connect/host.js", "hosts/desktop/host.js"]) {
      expect(readFileSync(path.join(root, host), "utf8")).not.toContain(
        "home.json",
      );
    }
  });
});
