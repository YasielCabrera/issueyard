// Resolves token values to sRGB and measures APCA contrast (0.0.98G-4g).
import type { Declarations } from "./css.js";

type Oklab = { L: number; a: number; b: number };
export type Rgb = [number, number, number];

function oklchToOklab(L: number, C: number, h: number): Oklab {
  const rad = (h * Math.PI) / 180;
  return { L, a: C * Math.cos(rad), b: C * Math.sin(rad) };
}

function oklabToSrgb({ L, a, b }: Oklab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gamma = (c: number) =>
    c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return linear.map((c) => Math.min(1, Math.max(0, gamma(c)))) as Rgb;
}

function srgbToOklab([r, g, b]: Rgb): Oklab {
  const linear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** Splits `a, b(c, d), e` at its top-level commas. */
function args(text: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") {
      depth++;
    } else if (text[i] === ")") {
      depth--;
    } else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...parts, text.slice(start).trim()];
}

/** An opaque token value as Oklab; throws on what the tokens never use. */
export function resolve(value: string, tokens: Declarations): Oklab {
  const v = value.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) {
    const next = tokens.get(ref[1]);
    if (!next) {
      throw new Error(`no value for ${ref[1]}`);
    }
    return resolve(next, tokens);
  }
  const oklch = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(v);
  if (oklch) {
    return oklchToOklab(Number(oklch[1]), Number(oklch[2]), Number(oklch[3]));
  }
  const hex = /^#([\da-f]{6})$/i.exec(v);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return srgbToOklab([
      (n >> 16) / 255,
      ((n >> 8) & 255) / 255,
      (n & 255) / 255,
    ]);
  }
  const mix = /^color-mix\((.*)\)$/.exec(v);
  if (mix) {
    const [space, first, second] = args(mix[1]);
    if (space !== "in oklab") {
      throw new Error(`unsupported ${v}`);
    }
    const share = /^(.*) ([\d.]+)%$/.exec(first);
    const p = share ? Number(share[2]) / 100 : 0.5;
    const a = resolve(share ? share[1] : first, tokens);
    const b = resolve(second, tokens);
    return {
      L: a.L * p + b.L * (1 - p),
      a: a.a * p + b.a * (1 - p),
      b: a.b * p + b.b * (1 - p),
    };
  }
  throw new Error(`unsupported color ${v}`);
}

export const toSrgb = (value: string, tokens: Declarations) =>
  oklabToSrgb(resolve(value, tokens));

/** APCA lightness contrast Lc of `text` on `background`, 0.0.98G-4g constants. */
export function apca(text: Rgb, background: Rgb): number {
  const luminance = ([r, g, b]: Rgb) => {
    const y = 0.2126729 * r ** 2.4 + 0.7151522 * g ** 2.4 + 0.072175 * b ** 2.4;
    return y < 0.022 ? y + (0.022 - y) ** 1.414 : y;
  };
  const yText = luminance(text);
  const yBg = luminance(background);
  if (Math.abs(yBg - yText) < 0.0005) {
    return 0;
  }
  if (yBg > yText) {
    const sapc = (yBg ** 0.56 - yText ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (yBg ** 0.65 - yText ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}
