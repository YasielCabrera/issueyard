/**
 * Rules that the reducers of several models share. Everything here is pure:
 * reducers re-run on every peer and must reach the same state (02 "Rules
 * every reducer follows").
 *
 * Optional inputs of an update operation follow one convention: a field that
 * is absent (`undefined`) leaves the state unchanged, and `null` clears it.
 * A field the state requires is only ever set, never cleared.
 */

/** The part of an action a reducer reads its verified signer from (Q18). */
export type SignedAction = {
  context?: {
    signer?: { user?: { address?: string }; app?: { key?: string } };
  };
};

/** Addresses are stored and compared in lowercase. */
export const normalizeAddress = (address: string) => address.toLowerCase();

export const sameAddress = (
  a: string | null | undefined,
  b: string | null | undefined,
) => a != null && b != null && a.toLowerCase() === b.toLowerCase();

/** The signer's address and app key, or nulls for an unsigned action. */
export function signerOf(action: SignedAction) {
  const signer = action.context?.signer;
  const address = signer?.user?.address;
  return {
    address: address ? normalizeAddress(address) : null,
    appKey: signer?.app?.key ?? null,
  };
}

/** The `Actor` of 03 for the signer of `action`. */
export function actorOf(action: SignedAction, label?: string | null) {
  return { ...signerOf(action), label: label ?? null, githubLogin: null };
}

/** The length of `value` after trimming is within `min` and `max`. */
export const trimmedLengthWithin = (value: string, min: number, max: number) =>
  value.trim().length >= min && value.trim().length <= max;

/** A hex color: `#rgb` or `#rrggbb`. */
export const isHexColor = (value: string) =>
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);

/** The longest workspace or project `icon`, an image's data URL included. */
export const TILE_ICON_MAX = 32 * 1024;

const IMAGE_DATA_URL =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** A workspace or project `icon` that is a raster image's base64 data URL. */
export const isImageIcon = (value: string) =>
  value.length <= TILE_ICON_MAX && IMAGE_DATA_URL.test(value);

/**
 * A workspace or project `icon`: short text such as an emoji, or a raster
 * image's base64 data URL, at most `TILE_ICON_MAX` characters either way.
 */
export const isTileIcon = (value: string) =>
  value.length <= TILE_ICON_MAX &&
  (!value.startsWith("data:") || IMAGE_DATA_URL.test(value));

/** The longest `actorLabel` an input may carry (03 "Actor"). */
export const ACTOR_LABEL_MAX = 80;

/** Parses `text` as a JSON object, or returns null when it is not one. */
export function parseJsonObject(
  text: string | null | undefined,
): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text as string);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
