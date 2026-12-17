// The desktop Switchboard's own key after its 7 days (15 "Desktop bootstrap",
// step 8): the app asks the owner to approve it again, reminds them after
// Later, and numbers issues again once they did.
import { t } from "../../../ui/strings/index.js";
import { expect, lapseHostKey, test } from "./fixture.js";
import { firstProject, newIssue, onboard, openNewIssue } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "host-key-lapse" } });

test(
  "the app asks the owner to approve its expired key, and the approval in Renown brings numbers back",
  { tag: "@slow" },
  async ({ page, desktop }, testInfo) => {
    test.setTimeout(280_000);
    const shot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(`${name}.png`),
        animations: "disabled",
      });
    const dialog = page.getByRole("dialog", { name: t("hostKey.title") });
    const banner = page.getByText(t("hostKey.banner"));
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "IY");
    await page.reload();
    await expect(
      page.getByRole("button", { name: t("header.newIssue"), exact: true }),
    ).toBeVisible();
    await expect(dialog.or(banner)).toHaveCount(0);

    const hostKey = await lapseHostKey(desktop);
    await page.goto("/acme/IY");
    await expect(dialog).toContainText(t("hostKey.body"));
    await shot("asking");
    await dialog.getByRole("button", { name: t("hostKey.later") }).click();
    await expect(banner).toBeVisible();
    await shot("banner");

    // Without its key the server can't number this one: it waits.
    await openNewIssue(page);
    await newIssue(page, "Created during the lapse");
    const waiting = page.getByRole("button", {
      name: /Created during the lapse/,
    });
    await expect(waiting.first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^IY-\d+ .*Created during/ }),
    ).toHaveCount(0);

    await page
      .getByRole("button", { name: t("hostKey.bannerAction"), exact: true })
      .click();
    const [renownTab] = await Promise.all([
      page.context().waitForEvent("page"),
      dialog
        .getByRole("button", { name: t("onboarding.hostKey.approve") })
        .click(),
    ]);
    await expect(dialog).toContainText(t("hostKey.inRenown"));
    await shot("waiting");
    await renownTab.getByRole("button", { name: "Approve as owner" }).click();
    await expect(page.getByText(t("hostKey.approved"))).toBeVisible();
    await expect(dialog.or(banner)).toHaveCount(0);
    await shot("approved");
    expect(desktop.renown.consoleApprovals.at(-1)?.appKey).toBe(hostKey);

    await openNewIssue(page);
    await newIssue(page, "Created after the approval");
    await expect(
      page.getByRole("button", { name: /^IY-\d+ .*Created after/ }).first(),
    ).toBeVisible();
    // The allocator's sweep picks up the one that waited, about a minute later.
    await expect(
      page.getByRole("button", { name: /^IY-\d+ .*Created during/ }).first(),
    ).toBeVisible({ timeout: 130_000 });
    await shot("numbered");
  },
);
