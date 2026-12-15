/**
 * Short names for values people act on but don't read (12 §4.7): a path, a link or a computer's full name. The full value goes
 * in a tooltip and is what Copy copies.
 */

const segments = (path: string) => path.split(/[\\/]+/).filter(Boolean);

/** A computer's name up to its first dot. An IP address stays whole. */
export function hostName(host: string): string {
  const name = host.trim();
  return /^[\d.]+$|:/.test(name) ? name : name.split(".")[0] || name;
}

/**
 * A folder's own name, without the hash a tool adds to a worktree's. A
 * worktree, `…/worktrees/<repository>/<name>`, has its repository in front.
 */
export function folderName(path: string): string {
  const parts = segments(path);
  const last = parts.at(-1);
  if (!last) return path;
  const name = last.replace(/-[0-9a-f]{12,}$/i, "");
  return parts.at(-3) === "worktrees" ? `${parts.at(-2)} / ${name}` : name;
}

/** The folder that holds `path`. */
export const parentFolder = (path: string) =>
  path.replace(/[\\/]+[^\\/]+[\\/]*$/, "") || "/";

/** The last two folders of a path, after an ellipsis when there are more. */
export function pathEnd(path: string): string {
  const parts = segments(path);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
}

/** A link's domain, or the link itself when it has none. */
export function linkDomain(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

/**
 * The readable end of a link's path, such as `jobs/8841`, to tell apart
 * links of one domain. Ids of 16 characters or more are left out.
 */
export function linkEnd(url: string): string {
  try {
    return segments(decodeURI(new URL(url).pathname))
      .slice(-2)
      .filter((part) => !/^(?:[0-9a-f-]{16,}|(?=.*\d)\w{16,})$/i.test(part))
      .join("/");
  } catch {
    return "";
  }
}
