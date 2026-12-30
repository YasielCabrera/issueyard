import { useDriveSession } from "./drive-context.js";
import { userKey } from "./browser-profile.js";
// Paths of our routes (12 §6) as plain strings. Screens live outside
// ui/routes/, whose tsconfig types route links, so they navigate by href.
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, type ComponentProps, type MouseEvent } from "react";
import { useAccountPreferences } from "./account.js";
import { drivePath } from "./organization-route.js";

const segment = encodeURIComponent;

export const paths = {
  workspace: (slug: string) => `/${slug}`,
  project: (slug: string, key: string) => `/${slug}/${segment(key)}`,
  issue: (slug: string, key: string) => `/${slug}/issue/${segment(key)}`,
  plan: (slug: string, key: string, planNumber: string) =>
    `/${slug}/issue/${segment(key)}/plans/${segment(planNumber)}`,
  workspaceSettings: (slug: string, section = "general") =>
    `/${slug}/settings/${section}`,
  projectSettings: (slug: string, key: string, section = "general") =>
    `/${slug}/${segment(key)}/settings/${section}`,
};

/** `href` with `?issue=<key>`, which opens the side panel over it (06 "Issue open mode"). */
export function withIssue(href: string, key: string | undefined) {
  const url = new URL(href, "http://x");
  if (key) url.searchParams.set("issue", key);
  else url.searchParams.delete("issue");
  return `${url.pathname}${url.search}`;
}

/** Navigates to an href through the router. */
export function useGo() {
  const router = useRouter();
  return useCallback(
    (href: string, options: { replace?: boolean } = {}) =>
      void router.navigate({ href, replace: options.replace }),
    [router],
  );
}

/**
 * Opens an issue the way the account prefers (06 "Issue open mode"): the
 * side panel over the current page, or the full page. `mode` forces one.
 */
export function useOpenIssue() {
  const go = useGo();
  const location = useRouterState({ select: (s) => s.location });
  const { preferences } = useAccountPreferences();
  const here = `${location.pathname}${location.searchStr}`;
  const page = preferences["issue.openMode"] === "page";
  return useCallback(
    // `from` is the location the panel opens over, when it isn't this one.
    (slug: string, key: string, mode?: "panel" | "page", from = here) => {
      if ((mode ?? (page ? "page" : "panel")) === "page")
        go(paths.issue(slug, key));
      else go(withIssue(from, key));
    },
    [go, here, page],
  );
}

/** An anchor that navigates through the router; a modified click opens the browser's way. */
export function AppLink({
  href,
  replace,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string; replace?: boolean }) {
  const go = useGo();
  const drive = useDriveSession();
  return (
    <a
      {...props}
      href={drive?.href(href) ?? href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        go(href, { replace });
      }}
    />
  );
}

const LAST_WORKSPACE = "issueyard:last-workspace";
const SCANNED_WORKSPACE = "issueyard:scanned-workspace";

/** Has the sign-in that follows open the workspace a scanned code named. Per tab, because it comes before the account is known. */
export function openFirst(driveId: string | undefined) {
  try {
    if (driveId) sessionStorage.setItem(SCANNED_WORKSPACE, drivePath(driveId));
    else sessionStorage.removeItem(SCANNED_WORKSPACE);
  } catch {
    // Without storage the last workspace opens instead.
  }
}

/** The last workspace opened on this device (03 "Account preferences": per device). */
export function lastWorkspace(): string | undefined {
  try {
    return (
      sessionStorage.getItem(SCANNED_WORKSPACE) ??
      localStorage.getItem(userKey(LAST_WORKSPACE)) ??
      undefined
    );
  } catch {
    return undefined;
  }
}

export function rememberWorkspace(slug: string) {
  try {
    sessionStorage.removeItem(SCANNED_WORKSPACE);
    localStorage.setItem(userKey(LAST_WORKSPACE), slug);
  } catch {
    // Without storage, `/` goes to onboarding, which finds the workspace again.
  }
}
