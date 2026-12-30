// 15-28 with the app's window open, as the shell restores: the owner backs
// up, makes an issue, restores the backup from About's list, and the window
// comes back on the restored data without sending that issue back. The
// shell's bridge is a stand-in: the folder dialog answers a folder, and the
// restart covers the page, restarts the stack and reopens `returnTo` in the
// same page, the way `restart_stack` does (hosts/desktop/shell/src/backup.rs).
import { readdirSync } from "node:fs";
import path from "node:path";
import { t } from "../../../ui/strings/index.js";
import { freshDataDir } from "../../desktop/stack.js";
import { expect, test } from "./fixture.js";
import { firstProject, newIssue, onboard, openNewIssue } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "restore" } });

// AC 15-28
test(
  "a restore in the app keeps out what the window synced after the backup",
  { tag: "@slow" },
  async ({ page, desktop }) => {
    test.setTimeout(240_000);
    const backups = freshDataDir("restore-backups");
    let requested = Promise.withResolvers<string>();
    await page.exposeBinding("__pick", () => backups);
    await page.exposeBinding("__restart", (_source, returnTo: string) => {
      requested.resolve(returnTo);
    });
    // Wait for the shell request, then for the server to finish copying
    // and restart. A directory can appear while the copy is still running.
    const restart = async () => {
      const returnTo = await requested.promise;
      requested = Promise.withResolvers<string>();
      await desktop.restart();
      await page.goto(returnTo);
    };
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "IY");
    await openNewIssue(page);
    await newIssue(page, "In the backup");
    await expect(page.getByText("IY-1").first()).toBeVisible({
      timeout: 30_000,
    });
    await page.addInitScript(() => {
      const w = window as unknown as Record<
        string,
        (...args: string[]) => Promise<unknown>
      >;
      (window as unknown as { phDesktop: unknown }).phDesktop = {
        pickBackupFolder: () => w.__pick(),
        restartStack: async (returnTo: string) => {
          void w.__restart(returnTo);
        },
      };
    });

    const backupPage = "/acme/settings/backup";
    await page.goto(backupPage);
    await page.getByRole("button", { name: t("settings.backup.now") }).click();
    await page
      .getByRole("button", {
        name: t("settings.backup.confirm.choose"),
      })
      .click();
    await restart();
    expect(readdirSync(backups)).toHaveLength(1);

    await page.goto("/acme/IY");
    await openNewIssue(page);
    await newIssue(page, "Made after the backup");
    await expect(page.getByText("IY-2").first()).toBeVisible({
      timeout: 30_000,
    });

    await page.goto(backupPage);
    await page
      .getByRole("list", { name: t("settings.restore.list") })
      .getByRole("listitem")
      .filter({ hasText: path.basename(backups) })
      .getByRole("button", {
        name: t("settings.restore.list.restoreLabel", { when: "" }).trim(),
      })
      .click();
    await page
      .getByRole("button", {
        name: t("settings.restore.confirm.submit"),
      })
      .click();
    await restart();
    await expect(page.getByText(t("settings.restore.last"))).toBeVisible({
      timeout: 120_000,
    });

    // The window is back on the restored Switchboard. Without the reset it
    // sends the later issue back within seconds.
    await page.goto("/acme/IY");
    await expect(page.getByText("In the backup").first()).toBeVisible({
      timeout: 60_000,
    });
    await page.waitForTimeout(15_000);
    await page.reload();
    await expect(page.getByText("In the backup").first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("Made after the backup")).toHaveCount(0);

    // The Switchboard numbers the next issue IY-2, so it doesn't hold the
    // later one either.
    await openNewIssue(page);
    await newIssue(page, "Made after the restore");
    await expect(page.getByText("IY-2").first()).toBeVisible({
      timeout: 30_000,
    });
  },
);
