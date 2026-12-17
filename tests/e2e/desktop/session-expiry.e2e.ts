// The end of a session (04 "Expiry", 12 §5.12): the login page takes the
// app's place when the sign-in runs out, also on the next start, and signing
// in brings back the same page. The Renown double signs credentials that
// really run out, so nothing here moves a clock.
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { main, sidebar } from "../shell.js";
import { DISPLAY_NAMES, expect, signIn, test } from "./fixture.js";
import {
  createProject,
  firstProject,
  onboard,
  openNewIssue,
} from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "session" } });
test.describe.configure({ mode: "serial" });

const seconds = (n: number) => n / 86_400;
/** Long enough to load the app and type, short enough to wait for. */
const SHORT = seconds(14);

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const issueTitle = (page: Page) =>
  page
    .getByRole("dialog", { name: t("issue.new.title") })
    .getByLabel(t("issue.title"), { exact: true });

/** Records whether any frame since the page started to load showed the app. */
const watchForApp = (page: Page) =>
  page.addInitScript(() => {
    const look = () => {
      const app = document.querySelector("[data-slot=sidebar-wrapper]");
      if (app?.firstElementChild?.checkVisibility({ visibilityProperty: true }))
        Object.assign(window, { sawApp: true });
      requestAnimationFrame(look);
    };
    look();
  });
const sawApp = (page: Page) => page.evaluate(() => "sawApp" in window);

// AC 04-24, AC 12-25
test(
  "a browser gets the login page after a sign-out, an expiry and a restart, and the same page after signing in",
  { tag: "@slow" },
  async ({ page, desktop }, testInfo) => {
    const shot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(`${name}.png`),
        animations: "disabled",
      });
    const signInAtRenown = async () => {
      await button(page, t("onboarding.signIn")).click();
      await page.getByRole("button", { name: "Sign in as owner" }).click();
    };
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Issueyard", "IY");

    await page
      .getByRole("button", { name: t("account.menu") })
      .first()
      .click();
    await page.getByRole("menuitem", { name: t("account.signOut") }).click();
    await expect(heading(page, t("login.signedOut.title"))).toBeVisible();
    await expect(sidebar(page)).toHaveCount(0);
    await expect(page.getByText(DISPLAY_NAMES.owner)).toBeVisible();
    await expect(page.getByText("Acme", { exact: true })).toBeVisible();
    // This install belongs to one account.
    await expect(button(page, t("login.other"))).toHaveCount(0);
    await shot("signed-out");

    desktop.renown.setLifetimeDays(SHORT);
    await signInAtRenown();
    await expect(page).toHaveURL(/\/acme\/IY$/);
    await expect(page.getByText(t("login.signedIn"))).toBeVisible();

    // The sign-in runs out under an open dialog.
    await openNewIssue(page);
    await issueTitle(page).fill("Half a thought");
    await expect(heading(page, t("login.expired.title"))).toBeVisible();
    await expect(heading(page, t("login.expired.title"))).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(sidebar(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/acme\/IY\?newIssue=1$/);
    await shot("expired");

    // Signing in there opens this tab and, untouched, the other one.
    const other = await page.context().newPage();
    await other.goto("/acme/IY");
    await expect(heading(other, t("login.expired.title"))).toBeVisible();
    await signInAtRenown();
    await expect(page.getByText(t("login.backAgain"))).toBeVisible();
    await expect(page.getByText(t("login.unfinished"))).toHaveCount(0);
    await expect(button(other, t("header.newIssue"))).toBeVisible();
    await expect(heading(page, t("login.expired.title"))).toBeVisible();
    await expect(heading(other, t("login.expired.title"))).toBeVisible();
    await other.close();

    await watchForApp(page);
    for (const path of ["/acme/IY", "/"]) {
      await page.goto(path);
      await expect(heading(page, t("login.expired.title"))).toBeVisible();
      await expect(page.getByText(t("notFound.title"))).toHaveCount(0);
      expect(await sawApp(page)).toBe(false);
    }

    // Until the scripts arrive, the icon stands in for the app's skeleton.
    await page.route(/\.js$/, (route) => route.abort());
    await page.goto("/");
    const skeleton = page.locator("div[data-ph-shell]");
    await expect(skeleton).toBeAttached();
    await expect(skeleton.locator("header")).toBeHidden();
    expect(
      await skeleton.evaluate(
        (node) => getComputedStyle(node, "::before").backgroundImage,
      ),
    ).toContain("image/webp");
    await shot("splash");
    await page.unroute(/\.js$/);

    await desktop.renown.goOffline();
    await page.goto("/acme/IY");
    await expect(heading(page, t("login.offline.title"))).toBeVisible();
    await expect(button(page, t("onboarding.signIn"))).toHaveCount(0);
    await shot("offline");
    await desktop.renown.goOnline();
    await button(page, t("onboarding.retry")).click();
    await expect(heading(page, t("login.expired.title"))).toBeVisible();

    // Leaving Renown's page without signing in.
    await button(page, t("onboarding.signIn")).click();
    await page.getByRole("button", { name: "Sign in as owner" }).waitFor();
    await page.goBack();
    await expect(page.getByText(t("login.unfinished"))).toBeVisible();
    await shot("unfinished");

    desktop.renown.setLifetimeDays(7);
    await signInAtRenown();
    await expect(page).toHaveURL(/\/acme\/IY$/);
    await expect(page.getByText(t("login.backAgain"))).toBeVisible();
    await expect(button(page, t("header.newIssue"))).toBeVisible();
    await expect(main(page).getByText(t("notFound.title"))).toHaveCount(0);
    expect(await sawApp(page)).toBe(true);
    await shot("back");
    // The new-issue dialog stores its draft, so it outlives the reload.
    await openNewIssue(page);
    await expect(issueTitle(page)).toHaveValue("Half a thought");
  },
);

// AC 04-24
test(
  "the desktop window waits for the browser, and keeps what was open",
  { tag: "@slow" },
  async ({ page, desktop }, testInfo) => {
    const shot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(`${name}.png`),
        animations: "disabled",
      });
    // The shell's part in a sign-in: it hands Renown's page to the browser.
    const opened: string[] = [];
    await page.exposeFunction("recordOpened", (url: string) => {
      opened.push(url);
    });
    const approve = () =>
      desktop.renown.approveConsole(opened.at(-1) ?? "", "owner");

    desktop.renown.setLifetimeDays(SHORT);
    await signIn(page, "owner");
    await expect(page).toHaveURL(/\/acme/);
    await page.addInitScript(() => {
      const { recordOpened } = window as unknown as {
        recordOpened: (url: string) => Promise<void>;
      };
      Object.assign(window, { phDesktop: { openExternal: recordOpened } });
    });
    await page.goto("/acme/IY");
    await expect(heading(page, t("login.expired.title"))).toBeVisible();

    await button(page, t("onboarding.signIn")).click();
    await expect(heading(page, t("login.waiting.title"))).toBeVisible();
    await shot("waiting");
    await button(page, t("login.waiting.reopen")).click();
    await expect.poll(() => opened.length).toBe(2);
    expect(opened[1]).toBe(opened[0]);
    await button(page, t("login.waiting.cancel")).click();
    await expect(heading(page, t("login.expired.title"))).toBeVisible();

    // Started on the login page: the app loads for the first time now.
    await button(page, t("onboarding.signIn")).click();
    await expect.poll(() => opened.length).toBe(3);
    await approve();
    await expect(page.getByText(t("login.backAgain"))).toBeVisible();
    await expect(button(page, t("header.newIssue"))).toBeVisible();

    // Nothing stores this dialog's text: the app behind the page holds it.
    await page.goto("/acme/settings/projects");
    await page.getByRole("button", { name: t("project.create.open") }).click();
    const projectName = page
      .getByRole("dialog", { name: t("project.create.title") })
      .getByLabel(t("project.create.name"));
    await projectName.fill("Kept while signed out");
    await expect(heading(page, t("login.expired.title"))).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    desktop.renown.setLifetimeDays(7);
    await button(page, t("onboarding.signIn")).click();
    await expect.poll(() => opened.length).toBe(4);
    await approve();
    await expect(projectName).toHaveValue("Kept while signed out");
    await shot("dialog-back");
    await createProject(page, "Made after the sign-in", "MAS");
    await expect(main(page).getByText("Made after the sign-in")).toBeVisible();
  },
);
