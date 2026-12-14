import { describe, expect, it, vi } from "vitest";
import {
  appPathFromDeepLink,
  desktopAppServes,
  openInAppLink,
} from "./open-in-app.js";

describe("links that open in the desktop app", () => {
  it("round-trips a page with its query and hash", () => {
    const path = "/powerhouse/issue/PH-243?tab=plan&x=a b#c";
    expect(appPathFromDeepLink(openInAppLink(path))).toBe(path);
    expect(appPathFromDeepLink("issueyard://open/?path=%2F")).toBe("/");
  });

  it("ignores links that leave the app's origin or name no page", () => {
    for (const url of [
      "issueyard://open",
      "issueyard://open?path=",
      "issueyard://open?path=powerhouse",
      "issueyard://open?path=%2F%2Fevil.example%2Fx",
      "issueyard://open?path=%2F%5Cevil.example",
      "issueyard://open?path=https%3A%2F%2Fevil.example",
      "issueyard://pair?path=%2F",
      "https://open?path=%2F",
      "not a url",
    ])
      expect(appPathFromDeepLink(url), url).toBeUndefined();
  });

  it("hands over only when the Switchboard says the app's window serves it", async () => {
    const answer = (body: unknown) =>
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
    const yes = answer({ data: { publicServerInfo: { desktopApp: true } } });

    expect(await desktopAppServes("http://127.0.0.1:7879", yes)).toBe(true);
    expect(yes).toHaveBeenCalledWith(
      "http://127.0.0.1:7879/graphql/issueyard-public",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      await desktopAppServes(
        "http://127.0.0.1:7879",
        answer({ data: { publicServerInfo: { desktopApp: false } } }),
      ),
    ).toBe(false);
    // An older server without the field, and one that isn't there.
    expect(
      await desktopAppServes(
        "http://127.0.0.1:7879",
        answer({ errors: [{ message: "Cannot query field" }] }),
      ),
    ).toBe(false);
    expect(
      await desktopAppServes(
        "http://127.0.0.1:7879",
        vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
      ),
    ).toBe(false);
  });
});
