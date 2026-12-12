/**
 * The display-name rule (03 "Account"), shared by `SET_DISPLAY_NAME`, the
 * home's and owners' mutations and the name fields. Pure, so the processors
 * and Connect can import it.
 */

/** The longest name an account may choose, in code points. */
export const DISPLAY_NAME_MAX = 60;

/** Control characters, newlines included, and the bidi embedding and isolate controls. */
const FORBIDDEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

/** A character that shows: neither whitespace nor an invisible format character. */
const VISIBLE = /[^\s\p{Cf}]/u;

/** `value` trimmed when it is a valid display name, else null. */
export function displayNameOf(value: string): string | null {
  const name = value.trim();
  if (FORBIDDEN.test(name) || !VISIBLE.test(name)) return null;
  return Array.from(name).length <= DISPLAY_NAME_MAX ? name : null;
}
