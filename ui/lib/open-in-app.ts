/**
 * Links open in the desktop app (15 "Links open in the app"): a browser tab
 * on the app's own Connect hands its page to the window with
 * `issueyard://open?path=<path>`, and the window opens that path.
 */

/** A path on this origin: never a scheme-relative `//host` or `/\host`. */
export function isAppPath(path: string): boolean {
  return (
    path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\")
  );
}

/** The link that opens `path` in the desktop app's window. */
export function openInAppLink(path: string): string {
  return `issueyard://open?${new URLSearchParams({ path })}`;
}

/** The path an `issueyard://open` link names; anything else is ignored. */
export function appPathFromDeepLink(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const target = parsed.host || parsed.pathname.replace(/^\/+|\/+$/g, "");
  if (parsed.protocol !== "issueyard:" || target !== "open") return undefined;
  const path = parsed.searchParams.get("path");
  return path && isAppPath(path) ? path : undefined;
}

type Fetch = typeof fetch;

/** Whether the desktop app's window serves the Switchboard at `origin`. */
export async function desktopAppServes(
  origin: string,
  fetchFn: Fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchFn(`${origin}/graphql/issueyard-public`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "query { publicServerInfo { desktopApp } }",
      }),
      signal: AbortSignal.timeout(5_000),
    });
    const answer = (await response.json()) as {
      data?: { publicServerInfo?: { desktopApp?: unknown } };
    };
    return answer.data?.publicServerInfo?.desktopApp === true;
  } catch {
    return false;
  }
}

const STAYS = "issueyard.openInBrowser";

/** This tab chose to stay in the browser, until it closes. */
export function staysInBrowser(): boolean {
  try {
    return sessionStorage.getItem(STAYS) === "1";
  } catch {
    return false;
  }
}

export function stayInBrowser(): void {
  try {
    sessionStorage.setItem(STAYS, "1");
  } catch {
    // Without storage the choice lasts until the page reloads.
  }
}
