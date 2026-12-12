import { isImageIcon } from "../../document-models/shared/rules.js";

/** The largest file the logo picker reads before shrinking it. */
export const LOGO_FILE_MAX = 10 * 1024 * 1024;

const SIDES = [128, 96, 64, 48];

/** The size an upload is shrunk toward, well under the icon limit. */
export const LOGO_TARGET = 16 * 1024;

export type LogoProblem = "notImage" | "tooLarge" | "unreadable";

export class LogoError extends Error {
  constructor(readonly problem: LogoProblem) {
    super(problem);
  }
}

/**
 * The tile icon for an uploaded logo (03 "Tile icons"): the image fitted
 * into the largest square of `SIDES` whose encoding is under `LOGO_TARGET`,
 * else the smallest one within the icon limit, as a WebP data URL, or PNG
 * where the browser can't encode WebP (Safari).
 */
export async function logoDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/") && !/\.ico$/i.test(file.name))
    throw new LogoError("notImage");
  if (file.size > LOGO_FILE_MAX) throw new LogoError("tooLarge");
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
    } catch {
      throw new LogoError("unreadable");
    }
    let smallest = "";
    for (const side of SIDES) {
      smallest = encode(image, side);
      if (smallest.length <= LOGO_TARGET && isImageIcon(smallest))
        return smallest;
    }
    if (isImageIcon(smallest)) return smallest;
  } finally {
    URL.revokeObjectURL(source);
  }
  throw new LogoError("tooLarge");
}

function encode(image: HTMLImageElement, side: number) {
  // An SVG without its own size has none; it fills the square.
  const natural = {
    width: image.naturalWidth || side,
    height: image.naturalHeight || side,
  };
  const scale = Math.min(1, side / Math.max(natural.width, natural.height));
  const width = Math.max(1, Math.round(natural.width * scale));
  const height = Math.max(1, Math.round(natural.height * scale));
  const size = Math.max(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new LogoError("unreadable");
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    (size - width) / 2,
    (size - height) / 2,
    width,
    height,
  );
  const webp = canvas.toDataURL("image/webp", 0.9);
  return webp.startsWith("data:image/webp")
    ? webp
    : canvas.toDataURL("image/png");
}
