// "Link" in the add bar takes one input (05 "Links"): GitHub pull request,
// GitHub issue and branch URLs and `owner/repo#n` are recognized; anything else is
// a URL, normalized to the key form of its kind.

export type ParsedLink =
  | { kind: "PULL_REQUEST" | "GITHUB_ISSUE"; key: string; url: string }
  | { kind: "BRANCH"; key: string; url: string }
  | { kind: "URL"; key: string; url: string }
  /** `owner/repo#n`: a pull request or a GitHub issue; the user says which. */
  | { kind: "AMBIGUOUS"; owner: string; repo: string; number: number }
  | { kind: "INVALID" };

const GITHUB =
  /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)\/(pull|issues|tree)\/([^\s?#]+)/i;
const SHORT = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#(\d+)$/;

export function parseLink(raw: string): ParsedLink {
  const text = raw.trim();
  const short = SHORT.exec(text);
  if (short)
    return {
      kind: "AMBIGUOUS",
      owner: short[1],
      repo: short[2],
      number: Number(short[3]),
    };
  const github = GITHUB.exec(text);
  if (github) {
    const owner = github[1].toLowerCase();
    const repo = github[2].toLowerCase();
    const [, , , what, rest] = github;
    if (what.toLowerCase() === "tree") {
      return {
        kind: "BRANCH",
        key: `github.com/${owner}/${repo}@${decodeURIComponent(rest)}`,
        url: text,
      };
    }
    const number = /^(\d+)/.exec(rest)?.[1];
    if (number) {
      const kind =
        what.toLowerCase() === "pull" ? "PULL_REQUEST" : "GITHUB_ISSUE";
      return {
        kind,
        key: `github.com/${owner}/${repo}#${number}`,
        url: `https://github.com/${owner}/${repo}/${what.toLowerCase()}/${number}`,
      };
    }
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: "INVALID" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return { kind: "INVALID" };
  url.hash = "";
  const key = url.toString().replace(/\/+$/, "");
  return { kind: "URL", key, url: key };
}

/** The key and URL of an `owner/repo#n` the user called a pull request or a GitHub issue. */
export function shortLink(
  owner: string,
  repo: string,
  number: number,
  kind: "PULL_REQUEST" | "GITHUB_ISSUE",
) {
  const o = owner.toLowerCase();
  const r = repo.toLowerCase();
  return {
    kind,
    key: `github.com/${o}/${r}#${number}`,
    url: `https://github.com/${o}/${r}/${kind === "PULL_REQUEST" ? "pull" : "issues"}/${number}`,
  };
}

/** Pull requests first, then branches, GitHub issues and URLs (05 "Links"). */
export const LINK_ORDER = [
  "PULL_REQUEST",
  "BRANCH",
  "GITHUB_ISSUE",
  "URL",
] as const;

/** The short ref a link row shows: `acme/api#30`, `acme/api@feature`, or the URL's host and path. */
export function shortRef(kind: string, key: string) {
  if (kind === "URL") return key.replace(/^https?:\/\//, "");
  return key.replace(/^github\.com\//, "");
}
