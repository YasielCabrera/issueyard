import { describe, expect, it } from "vitest";
import { apiBase } from "./pairing.js";

describe("the server URLs a bridge pairs with", () => {
  it("accepts https and 127.0.0.1", () => {
    expect(apiBase("https://api.iy.acme.dev")).toBe(
      "https://api.iy.acme.dev/api/issueyard",
    );
    expect(apiBase("http://127.0.0.1:7879")).toBe(
      "http://127.0.0.1:7879/api/issueyard",
    );
  });

  it("accepts http to a Tailscale name", () => {
    expect(apiBase("http://alice-mac.tail1234.ts.net:7879")).toBe(
      "http://alice-mac.tail1234.ts.net:7879/api/issueyard",
    );
  });

  it("refuses a bare tailnet address and other http hosts", () => {
    expect(() => apiBase("http://100.114.184.124:7879")).toThrow(
      /Tailscale name/,
    );
    expect(() => apiBase("http://example.com")).toThrow(/Tailscale name/);
    expect(() => apiBase("http://evil.ts.net.example.com")).toThrow();
  });
});
