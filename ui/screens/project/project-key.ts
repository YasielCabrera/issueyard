import {
  PROJECT_KEY,
  RESERVED_PROJECT_KEYS,
} from "../../lib/reserved-names.js";

/** A key suggestion from a project name: the initials, else its first letters, up to 4. */
export function keyFromName(name: string) {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const initials = words.map((w) => w[0]).join("");
  const key = (initials.length >= 2 ? initials : (words[0] ?? "")).replace(
    /^[^A-Z]+/,
    "",
  );
  return key.slice(0, 4);
}

/** What is wrong with a key as typed (03, 12 §6.1); null when it may be submitted. */
export function keyProblem(key: string): "pattern" | "reserved" | null {
  if (!PROJECT_KEY.test(key)) return "pattern";
  if (RESERVED_PROJECT_KEYS.includes(key)) return "reserved";
  return null;
}
