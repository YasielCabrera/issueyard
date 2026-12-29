/** @module-tag slow */
import {
  allIssues,
  card,
  closePanel,
  createIssue,
  firstProject,
  issueTitle,
  openIssue,
  renameIssue,
  workspaceNav,
  pendingChanges,
} from "./workspace.js";
import { t } from "../../ui/strings/index.js";
import { checkOfflineEngines, reconnect, requireOfflineFiles } from "./site.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import {
  packFixture,
  serveConnect,
  observe,
  createDrive,
  installAndDiscover,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

async function writePlan(page: Page, body: string, revision: number) {
  const plan = page.locator("[data-plan-page]");
  await plan.getByRole("button", { name: t("editor.markdownMode") }).click();
  await plan
    .getByRole("textbox", { name: t("plan.body.label"), exact: true })
    .fill(body);
  await plan
    .getByText(t("plan.revisionShort", { revision }), { exact: true })
    .waitFor({ timeout: 9000 });
  await plan.getByRole("button", { name: t("plan.done"), exact: true }).click();
  await plan.getByText(body, { exact: true }).first().waitFor();
}

async function offlineBoard(page: Page) {
  await allIssues(page);
  await openIssue(page, "South in Connect");
  const panel = page.locator('[data-slot="issue-panel"]');
  await panel
    .getByRole("button", { name: t("issue.property.status"), exact: true })
    .first()
    .click();
  await page.getByRole("option", { name: "In Progress" }).first().click();
  await closePanel(page);
  const column = page
    .getByTestId("board-column")
    .filter({ hasText: "In Progress" });
  await column.getByText("South in Connect", { exact: true }).click();
  await panel
    .getByRole("button", { name: t("plan.new"), exact: true })
    .first()
    .click();
  const plan = page.locator("[data-plan-page]");
  const title = plan.getByLabel(t("plan.title.label"));
  await title.fill("Offline checklist");
  await title.blur();
  await plan.getByText("r2", { exact: true }).waitFor();
  await writePlan(page, "First draft", 3);
  // Reopen the existing plan in view mode. The first link from New plan
  // requests edit mode even while the provisional plan is still offline.
  const saved = new URL(page.url());
  saved.searchParams.set(
    "iyPath",
    saved.searchParams.get("iyPath")!.split("?")[0],
  );
  return saved.href;
}

it.skipIf(!host)(
  "installs the archive in an independent Connect, signs in, reopens and syncs a workspace offline",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-connect-"));
    const archive = packFixture(join(tmp, "npm"));
    const tracker = await startTracker();
    const owner = await tracker.identity("alice");
    tracker.renown.account("alice");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      owner,
    );
    const home = {
      homeUrl: tracker.switchboard.url,
      appKey: info.data!.serverInfo.appKey,
    };
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive,
      renown: tracker.renown.url,
      home,
    });
    const start = (offline = false) =>
      chromium.launchPersistentContext(join(tmp, "profile"), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(offline),
      });
    let browser = await start();
    let page = await browser.newPage();
    let errors = observe(page);
    page.setDefaultTimeout(12000);
    async function restart(path: string) {
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      page.setDefaultTimeout(12000);
      await page.goto(site.origin + path);
      await page
        .locator(".iy-workspace")
        .getByTestId("drive-organization")
        .getByText("South", { exact: true })
        .waitFor({ timeout: 14000 });
    }
    try {
      await installAndDiscover(page, site, "alice");
      await page.getByLabel("Workspace name").fill("South", { timeout: 9000 });
      await page.getByRole("button", { name: "Create and open" }).click();
      await page.waitForURL("**/d/**", { timeout: 20000 });
      const surface = page.locator(".iy-workspace");
      await surface
        .getByTestId("drive-organization")
        .getByText("South", { exact: true })
        .waitFor({ timeout: 45000 });
      await requireOfflineFiles(page);
      await firstProject(page);
      await allIssues(page);
      await createIssue(page, "South in Connect");
      const panel = surface.locator('[data-slot="issue-panel"]');
      await panel
        .locator('[data-issue-key="APP-1"]')
        .first()
        .waitFor({ timeout: 18000 });
      const comment = panel
        .getByLabel(t("issue.comment.label"), { exact: true })
        .last();
      await comment.fill("From the installed editor");
      await comment.press("ControlOrMeta+Enter");
      await surface
        .getByText("From the installed editor", { exact: true })
        .waitFor({ timeout: 12000 });
      await surface
        .getByText("Saving…", { exact: true })
        .waitFor({ state: "hidden", timeout: 20000 });
      await expect
        .poll(() => pendingChanges(page), { timeout: 16000 })
        .toEqual([]);
      const issueId = new URL(page.url()).searchParams.get("iyIssue")!;
      const path = new URL(page.url()).pathname;
      const detail = page.url();
      await closePanel(page);
      await openIssue(page, "South in Connect");
      await expect.poll(() => page.url()).toBe(detail);
      await page.goBack();
      await panel.waitFor({ state: "hidden" });
      await page.goForward();
      await issueTitle(page).waitFor();
      await page.reload();
      await panel.locator('[data-issue-key="APP-1"]').first().waitFor();
      expect(page.url()).toBe(detail);
      // A modified click on a workspace link opens in the same Connect drive.
      await closePanel(page);
      const link = workspaceNav(page).getByRole("link", {
        name: "All issues",
        exact: true,
      });
      const [another] = await Promise.all([
        page.context().waitForEvent("page", { timeout: 12000 }),
        link.click({ button: "middle" }),
      ]);
      try {
        // Connect 6.3.18 keeps a second tab on "Waiting for another Connect
        // tab", so only the address can be checked here. The standalone build
        // has the fix, and its test opens a second tab.
        await another.waitForURL("**" + path + "**");
        expect(new URL(another.url()).pathname).toBe(path);
        expect(new URL(page.url()).searchParams.has("iyIssue")).toBe(false);
      } finally {
        await another.close();
      }
      await page.goto(detail);
      await issueTitle(page).waitFor();
      const state = async (id: string) =>
        (
          (await tracker.switchboard.client.read.get(id)).state as unknown as {
            global: {
              title: string;
              number: number;
              statusId: string;
              projectId: string;
              comments: { body: string }[];
            };
          }
        ).global;
      await expect
        .poll(async () => (await state(issueId)).comments.map((c) => c.body), {
          timeout: 30000,
        })
        .toContain("From the installed editor");
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await restart(path);
      await checkOfflineEngines(page, resolve(host!, ".ph/connect-build/dist"));
      const projectId = (await state(issueId)).projectId;
      const project = await tracker.switchboard.client.read.get(projectId);
      const statusId = (
        project.state as unknown as {
          global: { statuses: { id: string; name: string }[] };
        }
      ).global.statuses.find((s) => s.name === "In Progress")!.id;
      await page.goto(
        site.origin +
          path +
          "?iyPath=" +
          encodeURIComponent("/APP/settings/automation"),
      );
      const days = page.getByLabel(
        t("settings.project.automation.completedDays"),
        { exact: true },
      );
      await days.fill("43");
      await days.press("Enter");
      await page
        .getByText(/changes? not synced yet/)
        .first()
        .waitFor();
      await page.getByTestId("drive-organization").click();
      const planUrl = await offlineBoard(page);
      await page.goto(detail);
      const plans = async () => {
        const { results } = await tracker.switchboard.client.read.find({
          type: "issueyard/plan",
        });
        return results.map(
          (doc) => (doc.state as unknown as { global: unknown }).global,
        );
      };
      await renameIssue(page, "South after offline restart");
      await closePanel(page);
      await createIssue(page, "Offline work in South");
      const offlineId = new URL(page.url()).searchParams.get("iyIssue")!;
      expect(offlineId).not.toBe(issueId);
      expect((await state(issueId)).title).toBe("South in Connect");
      expect((await state(issueId)).statusId).not.toBe(statusId);
      expect(await plans()).toEqual([]);
      await restart(path + "?iyIssue=" + encodeURIComponent(offlineId));
      expect(await page.getByLabel("Title", { exact: true }).inputValue()).toBe(
        "Offline work in South",
      );
      await page.goto(detail);
      await page
        .locator('[data-slot="issue-panel"]')
        .getByText("In Progress", { exact: true })
        .first()
        .waitFor();
      await page.goto(planUrl);
      const plan = page.locator("[data-plan-page]");
      await plan.getByText("First draft", { exact: true }).first().waitFor();
      await plan
        .getByRole("button", { name: t("plan.edit"), exact: true })
        .click();
      await writePlan(page, "Revised after restart", 4);
      await site.network.setOffline(browser, false);
      await reconnect(page);
      const inspect = () =>
        page
          .evaluate(async () => {
            const sync = (
              window as unknown as {
                ph: {
                  reactorClientModule: {
                    reactorModule: {
                      syncModule: {
                        syncManager: { inspectRemotes(): Promise<unknown> };
                      };
                    };
                  };
                };
              }
            ).ph.reactorClientModule.reactorModule.syncModule.syncManager;
            return sync.inspectRemotes();
          })
          .catch((error) => String(error));
      if (process.env.ISSUEYARD_TRACE_SYNC)
        console.log("reconnect", JSON.stringify(await inspect()));
      await expect
        .poll(
          async () => (await state(offlineId).catch(() => undefined))?.number,
          { timeout: 55000 },
        )
        .toBe(2)
        .catch(async (error: unknown) => {
          console.error("sync status", JSON.stringify(await inspect()));
          throw error;
        });
      await expect
        .poll(async () => (await state(issueId)).title, { timeout: 20000 })
        .toBe("South after offline restart");
      await expect.poll(plans, { timeout: 30000 }).toMatchObject([
        {
          issueId,
          title: "Offline checklist",
          revision: 4,
          body: "Revised after restart",
        },
      ]);
      expect((await state(issueId)).statusId).toBe(statusId);
      await expect
        .poll(
          async () => {
            const project =
              await tracker.switchboard.client.read.get(projectId);
            return (
              project.state as unknown as {
                global: {
                  automation: { autoArchive: { completedDays: number } };
                };
              }
            ).global.automation.autoArchive.completedDays;
          },
          { timeout: 30000 },
        )
        .toBe(43);
      expect(
        (
          await tracker.switchboard.client.read.getOperations(projectId, {
            scopes: ["global"],
          })
        ).results.filter((op) => op.action.type === "SET_AUTOMATION"),
      ).toHaveLength(1);
      await expect
        .poll(() => pendingChanges(page), { timeout: 16000 })
        .toEqual([]);
      const before = (
        await tracker.switchboard.client.read.getOperations(issueId, {
          scopes: ["global"],
        })
      ).results;
      // One install can open many independent drives. A second organization
      // gets a fresh drive, even if its first project uses an existing key.
      const rail = page.getByRole("navigation", { name: "Drives and pages" });
      await createDrive(page, site);
      await page.getByRole("button", { name: "Find workspaces" }).click();
      await page.getByText("Create a workspace", { exact: true }).click();
      await page.getByLabel("Workspace name").fill("East");
      await page.getByRole("button", { name: "Create and open" }).click();
      await page
        .locator(".iy-workspace")
        .getByTestId("drive-organization")
        .getByText("East", { exact: true })
        .waitFor();
      expect(new URL(page.url()).pathname).not.toBe(path);
      expect(await card(page, "South after offline restart").count()).toBe(0);
      await firstProject(page, "Other application");
      await createIssue(page, "Only in East");
      await page
        .locator('[data-slot="issue-panel"] [data-issue-key="APP-1"]')
        .first()
        .waitFor();
      const eastId = new URL(page.url()).searchParams.get("iyIssue")!;
      expect(await state(eastId)).toMatchObject({
        title: "Only in East",
        number: 1,
      });
      // Switching from an open issue must leave the previous drive, even
      // though that drive's inner router is still mounted during navigation.
      await rail.getByRole("link", { name: "South", exact: true }).click();
      await page
        .getByTestId("drive-organization")
        .getByText("South", { exact: true })
        .waitFor();
      expect(new URL(page.url()).pathname).toBe(path);
      await allIssues(page);
      await card(page, "South after offline restart").waitFor();
      expect(await card(page, "Only in East").count()).toBe(0);
      expect(
        (
          await tracker.switchboard.client.read.getOperations(issueId, {
            scopes: ["global"],
          })
        ).results,
      ).toEqual(before);
      await restart(path);
      await allIssues(page);
      await card(page, "South after offline restart").waitFor();
      expect(await page.getByText("Only in East").count()).toBe(0);
    } catch (error) {
      console.error(
        "connect fixture",
        new URL(page.url()).pathname,
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        site.requests.slice(-25),
        errors.slice(-48),
        await page
          .locator("#root")
          .innerHTML()
          .then((s) => s.slice(0, 500))
          .catch(() => ""),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  420_000,
);
