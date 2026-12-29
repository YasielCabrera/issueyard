import { expect, it } from "vitest";
import { requireSecureUrl, sameOrigin } from "./origins.js";

it("matches the http address that 1.0.17 stored for a server behind TLS", () => {
  expect(sameOrigin("http://home.example", "https://home.example/")).toBe(true);
  expect(sameOrigin("http://home.example:8080", "https://home.example")).toBe(
    false,
  );
  expect(sameOrigin("http://other.example", "https://home.example")).toBe(
    false,
  );
  expect(sameOrigin("http://127.0.0.1", "https://127.0.0.1")).toBe(false);
  // Matching is not permission to use the plain address.
  expect(() => requireSecureUrl("ownerUrl", "http://home.example")).toThrow();
});
