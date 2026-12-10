// What the desktop build ships, pinned so a Powerhouse upgrade that changes
// it fails here (Q1 check 6, Q28). Opt-in: `pnpm test:desktop` sets
// ISSUEYARD_STACK_TESTS=1, and the build is the one the other desktop suites
// use. The stack starts on ISSUEYARD_TEST_SWITCHBOARD_PORT and
// ISSUEYARD_TEST_CONNECT_PORT, or 17879 and 16879.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildDesktopStack, projectRoot, startDesktopStack } from "./stack.ts";

const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879);
const START = 180_000;

/** 14 §8: the one policy the desktop Connect serves today, baked by the Connect build. */
const SERVED_CSP =
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'self';";

const browserDist = path.join(projectRoot, "dist", "browser");

/** The project folders the source maps of `dist/browser` draw from. */
function browserSourceRoots(): string[] {
  const roots = new Set<string>();
  for (const file of readdirSync(browserDist, { recursive: true })) {
    if (!String(file).endsWith(".map")) continue;
    const map = JSON.parse(
      readFileSync(path.join(browserDist, String(file)), "utf8"),
    ) as { sources?: string[] };
    for (const source of map.sources ?? [])
      roots.add(source.replace(/^(\.\.\/)+/, "").split("/")[0]);
  }
  return [...roots];
}

function metaPolicies(html: string): string[] {
  return [
    ...html.matchAll(
      /<meta[^>]+http-equiv="Content-Security-Policy"[^>]+content="([^"]*)"/gi,
    ),
  ].map((match) => match[1].replaceAll("&#39;", "'"));
}

describe.skipIf(!process.env.ISSUEYARD_STACK_TESTS)("the desktop build", () => {
  beforeAll(() => {
    buildDesktopStack();
  }, 600_000);

  it("offers other Connects no routes: no connect-routes.js, no connectRoutes, no ui/ code", () => {
    expect(existsSync(path.join(browserDist, "connect-routes.js"))).toBe(false);
    expect(
      readFileSync(
        path.join(projectRoot, "dist", "powerhouse.manifest.json"),
        "utf8",
      ),
    ).not.toContain("connectRoutes");
    const roots = browserSourceRoots();
    expect(roots).toContain("document-models");
    expect(roots).not.toContain("ui");
  });

  it(
    "serves Connect's baked CSP in one meta tag and in no header",
    { tags: ["slow"], timeout: START },
    async () => {
      const stack = await startDesktopStack({ switchboardPort, connectPort });
      try {
        for (const page of ["/", "/onboarding"]) {
          const response = await fetch(`${stack.connectUrl}${page}`);
          expect(response.status, page).toBe(200);
          expect(response.headers.get("content-security-policy")).toBeNull();
          expect(
            response.headers.get("content-security-policy-report-only"),
          ).toBeNull();
          expect(metaPolicies(await response.text()), page).toEqual([
            SERVED_CSP,
          ]);
        }
        const health = await fetch(`${stack.switchboardUrl}/health`);
        expect(health.headers.get("content-security-policy")).toBeNull();
      } finally {
        await stack.stop();
      }
    },
  );
});
