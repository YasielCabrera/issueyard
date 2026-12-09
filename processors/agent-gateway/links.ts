/**
 * `tl_ticket_link` targets (10 "Link targets"). A pull request or a GitHub issue,
 * as `ref` or `url`, becomes the normalized key `<host>/<owner>/<repo>#<n>`
 * in lower case; the route doesn't ask GitHub whether it exists.
 */
import { invalid, type ToolError } from "./errors.js";

export type LinkTarget = {
  kind: "PULL_REQUEST" | "GITHUB_ISSUE" | "BRANCH" | "URL";
  key: string;
  url: string | null;
  title: string | null;
};

const NAME = "[A-Za-z0-9_.-]+";
const HOST = "[A-Za-z0-9.-]+\\.[A-Za-z]{2,}";
const REF = new RegExp(
  `^(?:(${HOST})/)?(${NAME})/(${NAME})#([1-9][0-9]{0,9})$`,
);
const REF_FORMS =
  "Use owner/repo#30, host/owner/repo#30, or a https://host/owner/repo/pull/30 URL.";

/** The GitHub hosts this workspace may link (14 §7); github.com always. */
function hostAllowed(host: string, hosts: readonly string[]): boolean {
  return host === "github.com" || hosts.includes(host);
}

export function linkTarget(
  target: Record<string, unknown>,
  hosts: readonly string[],
): LinkTarget | ToolError {
  const kind = target.kind;
  if (kind === "url") {
    const url = typeof target.url === "string" ? target.url.trim() : "";
    let parsed: URL | undefined;
    try {
      parsed = new URL(url);
    } catch {
      parsed = undefined;
    }
    if (
      !parsed ||
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      url.length > 2000
    )
      return invalid(
        "target.url",
        "Give an http or https URL of at most 2,000 characters.",
      );
    const title =
      typeof target.title === "string" && target.title.trim()
        ? target.title.trim().slice(0, 500)
        : null;
    // The key is the URL in its normal form (05 "Links"): no fragment, a
    // lower-case host and no trailing slash.
    const path = parsed.pathname.replace(/\/+$/, "");
    const key = `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
    return { kind: "URL", key, url, title };
  }
  if (kind === "branch") {
    const repository =
      typeof target.repository === "string" ? target.repository.trim() : "";
    const name = typeof target.name === "string" ? target.name.trim() : "";
    const repo = new RegExp(`^(?:(${HOST})/)?(${NAME})/(${NAME})$`).exec(
      repository,
    );
    if (!repo || !name || name.length > 255 || /\s/.test(name))
      return invalid(
        "target.repository",
        "Give the repository as owner/repo and the branch name.",
      );
    const host = (
      (repo[1] as string | undefined) ?? "github.com"
    ).toLowerCase();
    if (!hostAllowed(host, hosts))
      return invalid("target.repository", `No connection reaches ${host}.`);
    return {
      kind: "BRANCH",
      key: `${host}/${repo[2]}/${repo[3]}`.toLowerCase() + `@${name}`,
      url: `https://${host}/${repo[2]}/${repo[3]}/tree/${encodeURIComponent(name)}`,
      title: null,
    };
  }
  const linkKind = kind === "pull_request" ? "PULL_REQUEST" : "GITHUB_ISSUE";
  const segment = kind === "pull_request" ? "pull" : "issues";
  let host: string;
  let owner: string;
  let repo: string;
  let number: string;
  if (typeof target.ref === "string") {
    const match = REF.exec(target.ref.trim());
    if (!match)
      return invalid(
        "target.ref",
        `"${target.ref}" isn't a reference. ${REF_FORMS}`,
      );
    [, host = "github.com", owner, repo, number] = match;
  } else {
    let parsed: URL;
    try {
      parsed = new URL(typeof target.url === "string" ? target.url.trim() : "");
    } catch {
      return invalid("target.url", `This isn't a URL. ${REF_FORMS}`);
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (
      parsed.protocol !== "https:" ||
      parts.length < 4 ||
      !new RegExp(`^${NAME}$`).test(parts[0]) ||
      !new RegExp(`^${NAME}$`).test(parts[1]) ||
      !/^[1-9][0-9]{0,9}$/.test(parts[3])
    )
      return invalid(
        "target.url",
        `This URL doesn't name a pull request or an issue. ${REF_FORMS}`,
      );
    if (parts[2] !== segment)
      return invalid(
        "target.url",
        `The URL names ${parts[2] === "pull" ? "a pull request" : "an issue"}, but kind is ${String(kind)}.`,
      );
    host = parsed.hostname;
    [owner, repo, , number] = parts;
  }
  host = host.toLowerCase();
  if (!hostAllowed(host, hosts))
    return invalid(
      "target",
      `No GitHub connection of this workspace reaches ${host}.`,
    );
  return {
    kind: linkKind,
    key: `${host}/${owner}/${repo}#${number}`.toLowerCase(),
    url: `https://${host}/${owner}/${repo}/${segment}/${number}`,
    title: null,
  };
}
