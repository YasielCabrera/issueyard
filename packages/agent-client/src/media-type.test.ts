import { describe, expect, it } from "vitest";
import { mediaTypeOf } from "./client.js";

describe("the media type the bridge declares for a file", () => {
  // AC 10-62
  it("is text/html for an HTML page, and application/octet-stream for an extension it doesn't know", () => {
    expect(mediaTypeOf("/tmp/out/report.html")).toBe("text/html");
    expect(mediaTypeOf("/tmp/out/REPORT.HTM")).toBe("text/html");
    expect(mediaTypeOf("/tmp/out/shot.png")).toBe("image/png");
    expect(mediaTypeOf("/tmp/out/data.xyz")).toBe("application/octet-stream");
  });
});
