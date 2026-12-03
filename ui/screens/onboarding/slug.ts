import {
  RESERVED_WORKSPACE_SLUGS,
  WORKSPACE_SLUG,
} from "../../lib/reserved-names.js";

/** A slug suggestion from a workspace name: lowercase ASCII words joined by dashes. */
export function slugFromName(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug;
}

export type SlugProblem = "pattern" | "reserved" | null;

/** What is wrong with a slug as typed (12 §5.10, §6.1); null when it may be submitted. */
export function slugProblem(slug: string): SlugProblem {
  if (!WORKSPACE_SLUG.test(slug)) return "pattern";
  if (RESERVED_WORKSPACE_SLUGS.includes(slug)) return "reserved";
  return null;
}
