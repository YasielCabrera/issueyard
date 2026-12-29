import type { RouterHistory } from "@tanstack/react-router";
import { drivePath } from "../lib/organization-route.js";

/** Connect changes the location before it unmounts the old drive. That
 * drive must not interpret its successor's URL as its own Home redirect. */
export function driveHistory(host: RouterHistory): RouterHistory {
  const { pathname } = host.location;
  const active = () => host.location.pathname === pathname;
  return {
    ...host,
    get location() {
      return host.location;
    },
    get length() {
      return host.length;
    },
    subscribe(listener) {
      return host.subscribe((event) => {
        if (event.location.pathname === pathname) listener(event);
      });
    },
    push(...args) {
      if (active()) host.push(...args);
    },
    replace(...args) {
      if (active()) host.replace(...args);
    },
  };
}

/** Connect owns the URL and the history stack. The inner router sees exactly
 * the workspace routes the standalone host sees. Never take a workspace ID
 * from search parameters, even for copied links or Back/Forward. */
export function driveNavigation(driveId: string, entry: URL) {
  const base = "/" + drivePath(driveId);
  const inside = (pathname: string) =>
    pathname === base || pathname.startsWith(base + "/");
  const input = ({ url }: { url: URL }) => {
    // TanStack also passes internal paths here for navigate({ href }).
    if (inside(url.pathname)) return url;
    const page = url.searchParams.get("iyPath") ?? "";
    const issue = url.searchParams.get("iyIssue");
    const result = new URL(base, url.origin);
    if (page.startsWith("/") && !page.startsWith("//")) {
      const target = new URL(base + page, url.origin);
      if (inside(target.pathname)) {
        result.pathname = target.pathname;
        result.search = target.search;
        result.hash = target.hash;
      }
    }
    // Older packages linked straight to a document ID.
    if (issue) result.searchParams.set("issue", issue);
    return result;
  };
  const output = ({ url }: { url: URL }) => {
    const result = new URL(entry.pathname, url.origin);
    result.search = entry.search;
    result.searchParams.delete("iyIssue");
    result.searchParams.delete("iyPath");
    if (!inside(url.pathname)) return result;
    const issue = url.searchParams.get("issue");
    if (issue) result.searchParams.set("iyIssue", issue);
    const search = new URLSearchParams(url.search);
    search.delete("issue");
    const page = url.pathname.slice(base.length) || "/";
    const query = search.size ? "?" + search.toString() : "";
    if (page !== "/" || query || url.hash)
      result.searchParams.set("iyPath", page + query + url.hash);
    return result;
  };
  return {
    rewrite: { input, output },
    href: (path: string) => {
      const baseUrl = path.startsWith("/")
        ? entry.origin
        : input({ url: new URL(window.location.href) });
      const url = output({ url: new URL(path, baseUrl) });
      return url.pathname + url.search;
    },
  };
}
