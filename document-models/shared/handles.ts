/** Member handles (03 MemberProfile.handle, P21). Pure, so the processors and Connect can import it. */

/** A handle: up to 39 lowercase letters, digits and dashes, not starting with a dash. */
export const HANDLE = /^[a-z0-9][a-z0-9-]{0,38}$/;

const HANDLE_MAX = 39;

const addressStandIn = (address: string) => address.slice(2, 8).toLowerCase();

/** Latin letters NFKD leaves whole, spelled the way a slug writes them. */
const TRANSLITERATED: Record<string, string> = {
  ß: "ss",
  ẞ: "ss",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  đ: "d",
  Đ: "d",
  þ: "th",
  Þ: "th",
  ı: "i",
};

/**
 * The Renown username, lowercased, when it is a handle; otherwise the
 * address stand-in. Not a display name.
 */
export function handleOf(username: string | null | undefined, address: string) {
  const fromName = username?.toLowerCase() ?? "";
  if (HANDLE.test(fromName)) return fromName;
  return addressStandIn(address);
}

/**
 * A handle derived from a display name: diacritics dropped, lowercase, each
 * run of other characters one dash, at most 39 characters. Null when nothing
 * of the name is left, as for a name in a script without Latin letters.
 */
export function handleFromName(name: string | null | undefined): string | null {
  const slug = (name ?? "")
    .replace(/[ßẞøØłŁæÆœŒđĐþÞı]/g, (letter) => TRANSLITERATED[letter])
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, HANDLE_MAX)
    .replace(/-+$/, "");
  return HANDLE.test(slug) ? slug : null;
}

/** The handle a new member starts from: from the name, else `handleOf`. */
export const handleBase = (
  name: string | null | undefined,
  username: string | null | undefined,
  address: string,
) => handleFromName(name) ?? handleOf(username, address);

/** `base`, or `base-2`, `base-3` and so on, whichever no one in `taken` has. */
export function uniqueHandle(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let handle = base;
  for (let n = 2; used.has(handle); n++) {
    const suffix = `-${n}`;
    const stem = base.slice(0, HANDLE_MAX - suffix.length).replace(/-+$/, "");
    handle = `${stem}${suffix}`;
  }
  return handle;
}

/**
 * Whether `handle` is the address stand-in, alone or with a suffix
 * `uniqueHandle` adds (`-2` to `-99`): the member never chose it.
 */
export function isAddressHandle(handle: string, address: string): boolean {
  const standIn = addressStandIn(address);
  return new RegExp(`^${standIn}(?:-(?:[2-9]|[1-9]\\d))?$`).test(handle);
}

/** An address as the UI abbreviates it: `0x7a7A…37f4`. */
export const shortAddress = (address: string) =>
  `${address.slice(0, 6)}…${address.slice(-4)}`;

/** A member's name: the display name, else a handle the member chose, else the short address. */
export function memberLabel(member: {
  address: string;
  handle: string;
  displayName?: string | null;
}): string {
  if (member.displayName) return member.displayName;
  return isAddressHandle(member.handle, member.address)
    ? shortAddress(member.address)
    : member.handle;
}
