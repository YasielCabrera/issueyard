import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkConnection,
  connectionLink,
  readConnectionLink,
} from "./connection-link.js";

const target = {
  origin: "https://desk.tail1234.ts.net",
  driveId: "drive-1",
  appKey: "did:key:zServer+/=",
};

afterEach(() => vi.unstubAllGlobals());

describe("a connection link", () => {
  it("carries the workspace's address and the server's key", () => {
    expect(readConnectionLink(connectionLink(target))).toEqual({
      ...target,
      address: "https://desk.tail1234.ts.net/d/drive-1",
    });
  });

  it("is also a copied workspace or server address", () => {
    expect(readConnectionLink(" https://issues.example.org/d/a1 ")).toEqual({
      address: "https://issues.example.org/d/a1",
      origin: "https://issues.example.org",
      driveId: "a1",
    });
    expect(readConnectionLink("https://issues.example.org")).toEqual({
      address: "https://issues.example.org",
      origin: "https://issues.example.org",
    });
  });

  it.each([
    "WIFI:S:home;P:secret;;",
    "http://issues.example.org/d/a1",
    "http://127.0.0.1:7879/d/a1",
    "https://issues.example.org/some/page",
    "https://user:pass@issues.example.org/d/a1",
    "issueyard://pair?server=https://issues.example.org",
    "issueyard://connect?url=javascript:alert(1)&key=k",
    "issueyard://connect",
  ])("is not %s", (text) => {
    expect(readConnectionLink(text)).toBeUndefined();
  });

  it("refuses a server with another key", async () => {
    const answer = (appKey: string) =>
      vi.stubGlobal("fetch", () =>
        Promise.resolve(
          Response.json({
            data: {
              publicServerInfo: {
                appKey,
                version: "9.0.0",
                minimumClientVersion: "0.0.0",
                trustedTeamMode: false,
              },
            },
          }),
        ),
      );
    const link = readConnectionLink(connectionLink(target))!;
    answer("did:key:zOther");
    await expect(checkConnection(link)).rejects.toThrow();
    answer(target.appKey);
    await expect(checkConnection(link)).resolves.toBeUndefined();
  });
});
