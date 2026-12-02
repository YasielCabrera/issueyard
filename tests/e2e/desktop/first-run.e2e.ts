// The first run on the desktop host in CI mode (04 "First run", 15 "Desktop
// bootstrap", 12 §5.10), through Connect's redirect sign-in to the Renown
// double. The tests share one stack and run in order: the first sign-in
// claims the install. first-run-signed-out.e2e.ts holds the pages before it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { t } from "../../../ui/strings/index.js";
import { shortAddress } from "../../../ui/shell/account-menu.js";
import { chooseTheme, main } from "../shell.js";
import { expect, finishFirstRun, signIn, test } from "./fixture.js";

test.describe.configure({ mode: "serial" });

const POPOVER_BG = { light: "oklch(0.998 0 0)", dark: "oklch(0.24 0 0)" };

const installRecord = (dataDir: string) =>
  path.join(dataDir, ".ph", "ticket-landia", "install.json");

// AC 04-1, AC 15-3, AC 16-8
test("signs in through Renown's redirect, claims the install and shows the signed-in shell", async ({
  page,
  desktop,
}, testInfo) => {
  await finishFirstRun(page, "owner");
  await page.screenshot({ path: testInfo.outputPath("first-run-done.png") });

  const record = JSON.parse(
    readFileSync(installRecord(desktop.stack.dataDir), "utf8"),
  ) as { address: string };
  expect(record.address).toBe(desktop.address.owner);
  expect(desktop.renown.signIns.map((s) => s.name)).toEqual(["owner"]);

  // The shell's account menu reads useRenownAuth(): the address and the
  // Renown profile's name.
  await page.goto("/nope/a/b/c");
  await expect(main(page).getByText(t("notFound.title"))).toBeVisible();
  await page
    .getByRole("button", { name: t("account.menu") })
    .first()
    .click();
  await expect(page.getByRole("menu")).toContainText(ACCOUNT_NAME);
  await expect(page.getByRole("menu")).toContainText(
    shortAddress(desktop.address.owner),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("signed-in-shell.png") });
});

const ACCOUNT_NAME = "Owner";

// AC 15-3
test("another account learns whose install this is, and the record stays", async ({
  browser,
  desktop,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await signIn(page, "intruder");
    await expect(
      page.getByText(
        t("onboarding.taken.title", {
          owner: shortAddress(desktop.address.owner),
        }),
      ),
    ).toBeVisible();
    const record = JSON.parse(
      readFileSync(installRecord(desktop.stack.dataDir), "utf8"),
    ) as { address: string };
    expect(record.address).toBe(desktop.address.owner);
  } finally {
    await context.close();
  }
});

// AC 12-5
test("a core confirmation follows the dark theme", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/nope/a/b/c");
  await expect(main(page).getByText(t("notFound.title"))).toBeVisible();
  await chooseTheme(page, "dark");
  // What showPHModal({ type: "deleteItem" }) does: the modal is held in the
  // PH store, which Connect binds to window.ph.
  await page.evaluate(() => {
    (window as { ph?: { modal?: unknown } }).ph!.modal = {
      type: "deleteItem",
      id: "none",
    };
  });
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe(POPOVER_BG.dark);
});
