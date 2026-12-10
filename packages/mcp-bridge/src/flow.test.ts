import { describe, expect, it } from "vitest";
import { approveLink } from "./flow.js";

describe("the approval link of a pairing the bridge started", () => {
  const started = { code: "ABCDEFGHJK", connectUrl: null };

  it("opens the hosted app with the code when the server names it", () => {
    expect(
      approveLink(
        "https://api.iy.acme.dev",
        { ...started, connectUrl: "https://iy.acme.dev/" },
        "Codex on box",
      ),
    ).toBe("https://iy.acme.dev/?pairAgent=ABCDEFGHJK&label=Codex%20on%20box");
  });

  it("opens the desktop app for a local server", () => {
    expect(
      approveLink("http://127.0.0.1:7879/api/issueyard", started, "Agent"),
    ).toBe(
      "issueyard://pair?server=http%3A%2F%2F127.0.0.1%3A7879&code=ABCDEFGHJK&label=Agent",
    );
  });

  it("is absent for a server whose app it can't name", () => {
    expect(approveLink("https://api.iy.acme.dev", started, "Agent")).toBe(null);
  });
});
