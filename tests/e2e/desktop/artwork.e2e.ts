// The artwork of 12 §4.6: every placement this stack can reach shows its
// wallpaper or spot, decoded, in light and in dark. With ISSUEYARD_ART_SHOTS
// set, it writes `<nn>-<place>-<theme>.png` there for review.
import path from "node:path";
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, finishFirstRun, test } from "./fixture.js";
import { firstProject } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "artwork" } });

const SHOTS = process.env.ISSUEYARD_ART_SHOTS;
const THEMES = ["light", "dark"] as const;
let shot = 0;

/** The wallpaper, or the shown image of a spot. */
const artImage = (page: Page, art: string) =>
  page
    .locator(
      art === "wall" ? 'img[data-art="wall"]' : `[data-art="spot-${art}"] img`,
    )
    .filter({ visible: true })
    .first();

async function expectDecoded(page: Page, art: string) {
  const image = artImage(page, art);
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate(async (img: HTMLImageElement) => {
        await img.decode().catch(() => undefined);
        return img.complete ? img.naturalWidth : 0;
      }),
    )
    .toBeGreaterThan(0);
}

/** Checks each piece of `art` in both themes and writes the review shots. */
async function place(page: Page, name: string, art: string[]) {
  shot += 1;
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveClass(
      theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
    );
    for (const piece of art) await expectDecoded(page, piece);
    if (SHOTS)
      await page.screenshot({
        animations: "disabled",
        path: path.join(
          SHOTS,
          `${String(shot).padStart(2, "0")}-${name}-${theme}.png`,
        ),
      });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Answers the index's `operation` queries with an error, or fails them as a network would. */
async function breakIndex(
  page: Page,
  operation: string,
  how: "abort" | { code: string },
) {
  await page.route("**/graphql/issueyard", async (route) => {
    if (!route.request().postData()?.includes(operation))
      return route.fallback();
    if (how === "abort") return route.abort("internetdisconnected");
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        data: null,
        errors: [{ message: how.code, extensions: { code: how.code } }],
      }),
    });
  });
}

const mainText = (page: Page, key: Parameters<typeof t>[0]) =>
  page.getByText(t(key), { exact: true }).first();

test(
  "every reachable placement shows its art, decoded, in both themes",
  { tag: "@slow" },
  async ({ page, desktop }) => {
    test.setTimeout(300_000);
    await page.emulateMedia({ colorScheme: "light" });

    await test.step("onboarding", async () => {
      await page.goto("/onboarding");
      await expect(
        page.getByRole("button", { name: t("onboarding.signIn") }),
      ).toBeVisible();
      await place(page, "onboarding", ["wall"]);
      await page.setViewportSize({ width: 390, height: 844 });
      await place(page, "onboarding-390", ["wall"]);
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await test.step("onboarding offline", async () => {
      const renown = new URL(desktop.renown.url).origin;
      await page.route(
        (url) => url.origin === renown,
        (route) => route.abort("internetdisconnected"),
      );
      await page.reload();
      await expect(mainText(page, "onboarding.offline.title")).toBeVisible();
      await place(page, "onboarding-offline", ["wall", "offline"]);
      await page.unrouteAll();
    });

    await test.step("invite", async () => {
      await page.goto("/invite/no-such-token");
      const spots = page
        .locator('[data-art^="spot-"]')
        .filter({ visible: true });
      await expect(spots).toBeVisible();
      const spot = await spots.getAttribute("data-art");
      await place(page, "invite", ["wall", spot!.replace("spot-", "")]);
    });

    await test.step("create workspace and first project", async () => {
      await finishFirstRun(page, "owner");
      await place(page, "onboarding-workspace", ["wall"]);
      await page.getByLabel(t("onboarding.workspace.name")).fill("Acme");
      await page
        .getByRole("button", { name: t("onboarding.workspace.create") })
        .click();
      await page.waitForURL(/\/acme$/);
      await expect(mainText(page, "project.first.title")).toBeVisible();
      await place(page, "first-project", ["start"]);
      await firstProject(page, "Tracker", "IY");
    });
    const at = (route: string) => `/acme${route}`;

    await test.step("inbox zero", async () => {
      await page.goto(at("/inbox"));
      await expect(mainText(page, "inbox.empty")).toBeVisible();
      await place(page, "inbox-zero", ["done"]);
    });

    await test.step("cycles", async () => {
      await page.goto(at("/IY/cycles"));
      await expect(
        mainText(page, "cycles.off.title").or(
          mainText(page, "cycles.empty.title"),
        ),
      ).toBeVisible();
      await place(page, "cycles", ["cycles"]);
    });

    await test.step("initiatives", async () => {
      await page.goto(at("/initiatives"));
      await expect(mainText(page, "initiatives.empty.title")).toBeVisible();
      await place(page, "initiatives-empty", ["initiatives"]);

      await page.goto(at("/IY/initiatives"));
      await expect(mainText(page, "initiatives.empty.filtered")).toBeVisible();
      await place(page, "initiatives-filtered", ["search"]);

      await page.goto(at("/initiatives/no-such-initiative"));
      await expect(mainText(page, "initiatives.detail.notFound")).toBeVisible();
      await place(page, "initiative-not-found", ["lost"]);

      // An explicit tab: without one, a failed first read stays "Loading".
      await breakIndex(page, "query Initiatives(", { code: "INTERNAL" });
      await page.goto(at("/initiatives?status=all"));
      await expect(mainText(page, "initiatives.loadError")).toBeVisible();
      await place(page, "initiatives-error", ["error"]);
      await page.unrouteAll();
    });

    await test.step("my issues", async () => {
      await page.goto(at("/my"));
      await expect(mainText(page, "views.state.my.assigned")).toBeVisible();
      await place(page, "my-issues", ["rest"]);
    });

    await test.step("views: search, error, offline, too many groups", async () => {
      await page.goto(at("/IY"));
      await expect(page.getByTestId("board-column").first()).toBeVisible();
      await page.keyboard.press("/");
      await page.keyboard.type("nothing like this");
      await expect(
        page.getByText(
          t("views.state.noSearch", { term: "nothing like this" }),
        ),
      ).toBeVisible();
      await place(page, "no-search-results", ["search"]);

      await breakIndex(page, "query IssueGroups(", { code: "INTERNAL" });
      await page.goto(at("/IY"));
      await expect(mainText(page, "views.state.error")).toBeVisible();
      await place(page, "list-error", ["error"]);
      await page.unrouteAll();

      await breakIndex(page, "query IssueGroups(", { code: "LIMIT_EXCEEDED" });
      await page.goto(at("/IY"));
      await expect(mainText(page, "views.state.tooManyGroups")).toBeVisible();
      await place(page, "too-many-groups", ["search"]);
      await page.unrouteAll();

      await breakIndex(page, "query IssueGroups(", "abort");
      await page.goto(at("/IY"));
      await expect(page.getByText(t("views.state.offlineBody"))).toBeVisible();
      await place(page, "list-offline", ["offline"]);
      await page.unrouteAll();
    });

    await test.step("not found", async () => {
      await page.goto("/no-such-workspace");
      await expect(mainText(page, "notFound.title")).toBeVisible();
      await place(page, "404", ["wall"]);

      await page.goto(at("/IY?issue=IY-999"));
      await expect(mainText(page, "issue.notFound")).toBeVisible();
      await place(page, "issue-not-found", ["lost"]);

      await page.goto(at("/issue/IY-1/plans/9"));
      await expect(mainText(page, "plan.notFound")).toBeVisible();
      await place(page, "plan-not-found", ["lost"]);
    });

    await test.step("dashboard widget", async () => {
      await page.goto(at("/dashboards/overview"));
      await expect(
        page.getByText(t("dashboards.empty")).filter({ visible: true }).first(),
      ).toBeVisible();
      await place(page, "dashboard-widget", ["empty"]);
    });

    await test.step("settings lists and About", async () => {
      await page.goto(at("/IY/settings/labels"));
      await expect(
        mainText(page, "settings.project.labels.empty"),
      ).toBeVisible();
      await place(page, "settings-labels", ["empty"]);

      await page.goto(at("/settings/agents"));
      await expect(mainText(page, "settings.agents.empty")).toBeVisible();
      await place(page, "settings-agents", ["empty"]);

      await page.goto(at("/settings/about"));
      await expect(
        page.getByRole("heading", { level: 1, name: t("settings.about") }),
      ).toBeVisible();
      await place(page, "settings-about", ["wall"]);
    });

    await test.step("command palette", async () => {
      await page.goto(at("/IY"));
      await expect(page.getByTestId("board-column").first()).toBeVisible();
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: t("palette.title") });
      await palette.getByRole("combobox").fill("qqqq zzzz nothing");
      await expect(palette.getByText(t("palette.empty"))).toBeVisible();
      await place(page, "palette", ["search"]);
    });
  },
);
