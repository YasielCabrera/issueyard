import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), "utf8");

describe("desktop app identity", () => {
  it("app.json and host.js name the same identifier", () => {
    const { identifier } = JSON.parse(read("./app.json")) as {
      identifier: string;
    };
    const appId = /appId:\s*"([^"]+)"/.exec(read("./host.js"))?.[1];
    expect(identifier).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i);
    expect(appId).toBe(identifier);
  });
});
