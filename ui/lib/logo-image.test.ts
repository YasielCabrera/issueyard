// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOGO_TARGET, LogoError, logoDataUrl } from "./logo-image.js";

const png = (name = "logo.png", type = "image/png") =>
  new File(["png"], name, { type });

/** A decoded image of the given size, and a canvas that encodes `encoded(side)`. */
function stubBrowser(
  size: { width: number; height: number },
  encoded: (side: number, type: string) => string,
) {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue();
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
    size.width,
  );
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(
    size.height,
  );
  const draws: number[][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: (_: unknown, ...box: number[]) => draws.push(box),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
    function (this: HTMLCanvasElement, type = "image/png") {
      return encoded(this.width, type);
    },
  );
  return draws;
}

const url = (type: string, length: number) =>
  `data:${type};base64,${"A".repeat(length)}`;

afterEach(() => vi.restoreAllMocks());

describe("an uploaded logo", () => {
  it("fits a wide image into a 128 px square, centered, as WebP", async () => {
    const draws = stubBrowser({ width: 300, height: 150 }, (_, type) =>
      url(type, 100),
    );
    expect(await logoDataUrl(png())).toBe(url("image/webp", 100));
    expect(draws).toEqual([[0, 32, 128, 64]]);
  });

  it("keeps a small image at its own size", async () => {
    const draws = stubBrowser({ width: 32, height: 32 }, (_, type) =>
      url(type, 100),
    );
    await logoDataUrl(png());
    expect(draws).toEqual([[0, 0, 32, 32]]);
  });

  it("falls back to PNG where the browser can't encode WebP", async () => {
    stubBrowser({ width: 64, height: 64 }, () => url("image/png", 100));
    expect(await logoDataUrl(png())).toBe(url("image/png", 100));
  });

  it("steps down until the logo is under the target size", async () => {
    const draws = stubBrowser({ width: 512, height: 512 }, (side) =>
      url("image/webp", side >= 96 ? LOGO_TARGET + 1 : 100),
    );
    expect(await logoDataUrl(png())).toBe(url("image/webp", 100));
    expect(draws.map((box) => box[2])).toEqual([128, 96, 64]);
  });

  it("takes the smallest size when none is under the target", async () => {
    const draws = stubBrowser({ width: 512, height: 512 }, (side) =>
      url("image/webp", LOGO_TARGET + side),
    );
    expect(await logoDataUrl(png())).toBe(url("image/webp", LOGO_TARGET + 48));
    expect(draws.map((box) => box[2])).toEqual([128, 96, 64, 48]);
  });

  it("takes an .ico file the system gives no type", async () => {
    stubBrowser({ width: 16, height: 16 }, (_, type) => url(type, 10));
    expect(await logoDataUrl(png("favicon.ico", ""))).toBe(
      url("image/webp", 10),
    );
  });

  it("refuses a file that isn't an image or doesn't decode", async () => {
    await expect(logoDataUrl(png("notes.txt", "text/plain"))).rejects.toEqual(
      new LogoError("notImage"),
    );
    vi.spyOn(HTMLImageElement.prototype, "decode").mockRejectedValue(
      new Error("bad"),
    );
    await expect(logoDataUrl(png())).rejects.toEqual(
      new LogoError("unreadable"),
    );
  });
});
