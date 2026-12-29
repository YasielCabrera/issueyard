/** @module-tag slow */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import { ISSUEYARD_ICON } from "../../document-models/shared/drive-icon.js";
import { t } from "../../ui/strings/index.js";
import {
  allIssues,
  openIssue,
  checkWorkspace,
  workspaceNav,
  createIssue,
  issueTitle,
} from "./workspace.js";
import {
  installAndDiscover,
  observe,
  packFixture,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

it.skipIf(!host)(
  "uses the desktop workspace and keeps the Connect drive icon in sync with its organization",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-availability-"));
    const tracker = await startTracker();
    tracker.renown.account("alice");
    const alice = await tracker.identity("alice");
    const workspace = await tracker.createWorkspace(alice, "south");
    const project = await tracker.createProject(alice, workspace, "APP");
    await tracker.createIssue(workspace, project, "First copy");
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive: packFixture(join(tmp, "npm")),
      renown: tracker.renown.url,
      home: {
        homeUrl: tracker.switchboard.url,
        appKey: tracker.switchboard.identity.appKey,
      },
    });
    const browser = await chromium.launchPersistentContext(
      join(tmp, "profile"),
      {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(),
      },
    );
    const page = await browser.newPage();
    const logs = observe(page);
    page.setDefaultTimeout(15000);
    try {
      await installAndDiscover(page, site, "alice");
      const setup = page.locator(".iy-embed");
      const choice = setup.getByRole("button", { name: /south/ });
      await choice.waitFor();
      // Package CSS is loaded by the host. Check the rendered artwork,
      // typography and a narrow viewport in that host, outside the editor.
      await setup
        .locator('img[data-art="wall"]')
        .evaluate((image) => (image as HTMLImageElement).decode());
      const setupFont = await setup.evaluate(
        (el) => getComputedStyle(el).fontFamily,
      );
      expect(setupFont).toContain("InterVariable");
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await choice.getByText(workspace.driveId).isVisible()).toBe(true);
      expect(
        await setup.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await page.setViewportSize(viewport);
      await choice.click();
      const app = page.locator(".iy-workspace");
      const tile = app.getByTestId("drive-organization");
      const rail = page.locator('img[alt="south"]').first();
      const currentIcon = async () =>
        (
          (await tracker.switchboard.client.read.get(workspace.driveId))
            .state as unknown as { global: { icon: string } }
        ).global.icon;
      const checkIcon = async (icon: string) => {
        await expect.poll(currentIcon, { timeout: 9000 }).toBe(icon);
        await expect
          .poll(() => rail.getAttribute("src", { timeout: 1500 }), {
            timeout: 16000,
          })
          .toBe(icon);
        await expect
          .poll(() =>
            tile.locator("img").getAttribute("src", { timeout: 1500 }),
          )
          .toBe(icon);
      };
      await tile.waitFor({ timeout: 22000 });
      expect(await app.evaluate((el) => getComputedStyle(el).fontFamily)).toBe(
        setupFont,
      );
      await checkIcon(ISSUEYARD_ICON);
      expect(await app.getByTestId("workspace-switcher").count()).toBe(0);
      await checkWorkspace(page, true);

      const visit = (name: string) =>
        workspaceNav(page).getByRole("link", { name, exact: true }).click();
      const checkParent = async (segment: string) => {
        const selected = () =>
          new URL(page.url()).searchParams.get("iyPath")?.split("?")[0];
        await expect
          .poll(selected, { timeout: 12000 })
          .toMatch(new RegExp("^/" + segment + "/(?!overview$)[^/]+$"));
        const id = selected()!.split("/").pop()!;
        await expect
          .poll(
            async () => {
              const edges =
                await tracker.switchboard.client.read.getIncomingRelationshipEdges(
                  id,
                );
              return edges.results.map((e) => e.sourceId);
            },
            { timeout: 18000 },
          )
          .toEqual([workspace.driveId]);
      };
      await visit("Initiatives");
      await app.getByText(t("initiatives.empty.title")).waitFor();
      await page.keyboard.press("i");
      await page
        .getByLabel(t("initiatives.create.name"))
        .fill("Reliability push");
      await page.getByRole("checkbox", { name: "APP", exact: true }).check();
      await page
        .getByRole("button", { name: t("initiatives.create.submit") })
        .click();
      await checkParent("initiatives");
      expect(
        await app.getByLabel(t("initiatives.detail.titleLabel")).inputValue(),
      ).toBe("Reliability push");
      const note = "Next milestone agreed";
      await app.getByLabel(t("initiatives.updates.composer")).fill(note);
      await app
        .getByRole("button", { name: t("initiatives.updates.post") })
        .click();
      await app.getByText(note).first().waitFor();
      await visit("Dashboards");
      await expect
        .poll(
          () =>
            app
              .getByRole("region", {
                name: t("dashboards.overview.open"),
                exact: true,
              })
              .getByTestId("issue-count-value")
              .innerText({ timeout: 1500 }),
          { timeout: 15000 },
        )
        .toBe("1");
      await app
        .getByRole("button", { name: t("dashboards.edit.start") })
        .click();
      await app
        .getByRole("button", { name: t("dashboards.edit.addWidget") })
        .click();
      const burnup = t("dashboards.type.burnup");
      await page
        .getByRole("button", { name: new RegExp("^" + burnup) })
        .click();
      await app.getByRole("region", { name: burnup }).waitFor();
      await app
        .getByRole("button", { name: t("dashboards.edit.save") })
        .click();
      await checkParent("dashboards");
      await page.reload();
      await app
        .getByRole("region", { name: burnup })
        .waitFor({ timeout: 20000 });
      await visit("Initiatives");
      await app.getByText("Reliability push", { exact: true }).first().click();
      await app.getByText(note).first().waitFor();
      await app
        .getByRole("link", { name: t("sidebar.settings"), exact: true })
        .click();
      const file = app.getByTestId("logo-file");
      await file.setInputFiles({
        name: "org.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#007455"/></svg>',
        ),
      });
      const custom = await app
        .getByRole("img", { name: t("logo.current") })
        .locator("img")
        .getAttribute("src");
      expect(custom).toMatch(/^data:image\//);
      expect(custom).not.toBe(ISSUEYARD_ICON);
      await checkIcon(custom!);
      await app.getByRole("button", { name: t("logo.remove") }).click();
      await checkIcon(ISSUEYARD_ICON);
      await tile.click();
      await allIssues(page);
      await openIssue(page, "First copy");
      await page.keyboard.press("Escape");
      await app
        .locator('[data-slot="issue-panel"]')
        .waitFor({ state: "hidden" });
      await createIssue(page, "New from the shared editor");
      expect(await issueTitle(page).inputValue()).toBe(
        "New from the shared editor",
      );
    } catch (error) {
      console.error(
        await page
          .locator("body")
          .innerText({ timeout: 3000 })
          .catch(() => ""),
        logs.slice(-12),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  100000,
);
