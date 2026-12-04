// Paths of our routes (12 §6) as plain strings. Screens live outside
// ui/routes/, whose tsconfig types route links, so they navigate by href.
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, type ComponentProps, type MouseEvent } from "react";
import { useAccountPreferences } from "./account.js";

const segment = encodeURIComponent;

export const paths = {
  workspace: (slug: string) => `/${slug}`,
  project: (slug: string, key: string) => `/${slug}/${segment(key)}`,
  ticket: (slug: string, key: string) => `/${slug}/ticket/${segment(key)}`,
  plan: (slug: string, key: string, planNumber: string) =>
    `/${slug}/ticket/${segment(key)}/plans/${segment(planNumber)}`,
  workspaceSettings: (slug: string, section = "general") =>
    `/${slug}/settings/${section}`,
  projectSettings: (slug: string, key: string, section = "general") =>
    `/${slug}/${segment(key)}/settings/${section}`,
};

/** `href` with `?ticket=<key>`, which opens the side panel over it (06 "Ticket open mode"). */
export function withTicket(href: string, key: string | undefined) {
  const url = new URL(href, "http://x");
  if (key) url.searchParams.set("ticket", key);
  else url.searchParams.delete("ticket");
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
 * Opens a ticket the way the account prefers (06 "Ticket open mode"): the
 * side panel over the current page, or the full page. `mode` forces one.
 */
export function useOpenTicket() {
  const go = useGo();
  const location = useRouterState({ select: (s) => s.location });
  const { preferences } = useAccountPreferences();
  const here = `${location.pathname}${location.searchStr}`;
  const page = preferences["ticket.openMode"] === "page";
  return useCallback(
    // `from` is the location the panel opens over, when it isn't this one.
    (slug: string, key: string, mode?: "panel" | "page", from = here) => {
      if ((mode ?? (page ? "page" : "panel")) === "page")
        go(paths.ticket(slug, key));
      else go(withTicket(from, key));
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
  return (
    <a
      {...props}
      href={href}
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

const LAST_WORKSPACE = "ticket-landia:last-workspace";

/** The last workspace opened on this device (03 "Account preferences": per device). */
export function lastWorkspace(): string | undefined {
  try {
    return localStorage.getItem(LAST_WORKSPACE) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberWorkspace(slug: string) {
  try {
    localStorage.setItem(LAST_WORKSPACE, slug);
  } catch {
    // Without storage, `/` goes to onboarding, which finds the workspace again.
  }
}
