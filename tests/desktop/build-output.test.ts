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
function browserSources(): string[] {
  const roots = new Set<string>();
  for (const file of readdirSync(browserDist, { recursive: true })) {
    if (!String(file).endsWith(".map")) continue;
    const map = JSON.parse(
      readFileSync(path.join(browserDist, String(file)), "utf8"),
    ) as { sources?: string[] };
    for (const source of map.sources ?? [])
      roots.add(source.replace(/^(\.\.\/)+/, ""));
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

  it("offers only the drive editor and approved shared modules", () => {
    // Other packages share the Connect that installs this one.
    expect(existsSync(path.join(browserDist, "connect-routes.js"))).toBe(false);
    const manifest = JSON.parse(
      readFileSync(
        path.join(projectRoot, "dist", "powerhouse.manifest.json"),
        "utf8",
      ),
    ) as { connectRoutes?: boolean; apps: unknown[] };
    expect(manifest.connectRoutes ?? false).toBe(false);
    expect(manifest.apps).toContainEqual(
      expect.objectContaining({
        id: "workspace-app",
        documentTypes: [
          "powerhouse/document-drive",
          "powerhouse/reactor-drive",
        ],
      }),
    );
    // The package must contain the actual workspace, without registering
    // the standalone root, onboarding or catalog on someone else's Connect.
    const sources = browserSources();
    expect(sources.some((s) => s.startsWith("document-models/"))).toBe(true);
    expect(sources).toEqual(
      expect.arrayContaining([
        "ui/embedded/workspace.tsx",
        "ui/shell/shell.tsx",
        "ui/shell/app-sidebar.tsx",
        "ui/screens/views/view-screen.tsx",
        "ui/screens/issue/issue-detail.tsx",
        "ui/screens/initiatives/list.tsx",
        "ui/screens/dashboards/documents.ts",
        "ui/screens/plan/page.tsx",
      ]),
    );
    expect(
      sources.filter(
        (s) =>
          s.startsWith("ui/routes/") &&
          !s.startsWith("ui/routes/_app/$workspace/"),
      ),
    ).toEqual([]);
    expect(sources).toContain("ui/strings/drive.ts");
    expect(sources.filter((s) => s.startsWith("hosts/"))).toEqual([]);
    for (const entry of ["index.js", "reactor/index.js"]) {
      const source = readFileSync(path.join(browserDist, entry), "utf8");
      for (const version of [
        "IssueV1",
        "IssueV2",
        "AccountV1",
        "AccountV2",
        "AccountV3",
        "ReactorGroupV1",
      ])
        expect(source).toContain(version);
    }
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
