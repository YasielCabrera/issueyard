// A first run on a machine without a network (04 "First run", 12 §5.10):
// the stack starts while the Renown double can't be reached.
import { existsSync } from "node:fs";
import path from "node:path";
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: false } });

// AC 04-2, AC 12-11
test("a first run without a network offers only Retry, and creates nothing", async ({
  page,
  desktop,
}, testInfo) => {
  const record = path.join(
    desktop.stack.dataDir,
    ".ph",
    "ticket-landia",
    "install.json",
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText(t("onboarding.offline.title"))).toBeVisible();
  await expect(page.getByText(t("onboarding.offline.body"))).toBeVisible();
  await expect(page.getByRole("button")).toHaveText([t("onboarding.retry")]);
  await page.screenshot({ path: testInfo.outputPath("offline-first-run.png") });

  await page.getByRole("button", { name: t("onboarding.retry") }).click();
  await expect(page.getByText(t("onboarding.offline.title"))).toBeVisible();
  expect(existsSync(record)).toBe(false);
  expect(desktop.renown.signIns).toEqual([]);

  await desktop.renown.goOnline();
  await page.getByRole("button", { name: t("onboarding.retry") }).click();
  await expect(
    page.getByRole("button", { name: t("onboarding.signIn") }),
  ).toBeVisible();
  expect(existsSync(record)).toBe(false);
});
