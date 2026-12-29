/** @module-tag slow */
import {
  allIssues,
  openIssue,
  issueTitle,
  pendingChanges,
} from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import {
  installAndOpen,
  observe,
  packFixture,
  reconnect,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
it.skipIf(!host)(
  "keeps a removed member's pending work but closes the cached drive until a verified regrant",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-membership-"));
    const tracker = await startTracker();
    const alice = await tracker.identity("alice");
    const bob = await tracker.identity("bob");
    tracker.renown.account("bob");
    const ws = await tracker.createWorkspace(alice, "restricted-access");
    const project = await tracker.createProject(alice, ws, "APP");
    const id = await tracker.createIssue(ws, project, "Original title");
    const grant = async () => {
      const result = await tracker.call(
        "mutation ($input:SetRoleInput!) {setRole(input:$input)}",
        {
          input: {
            workspaceId: ws.workspaceId,
            address: bob.address,
            role: "MEMBER",
          },
        },
        alice,
      );
      expect(result.errors).toEqual([]);
    };
    await grant();
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo{appKey}}",
      {},
      bob,
    );
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive: packFixture(join(tmp, "npm")),
      renown: tracker.renown.url,
      home: {
        homeUrl: tracker.switchboard.url,
        appKey: info.data!.serverInfo.appKey,
      },
    });
    const launch = (offline = false) =>
      chromium.launchPersistentContext(join(tmp, "browser"), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(offline),
      });
    let browser = await launch();
    let page = await browser.newPage();
    const logs = [observe(page)];
    const ownerTitle = async () =>
      (
        (await tracker.switchboard.client.read.get(id)).state as unknown as {
          global: { title: string };
        }
      ).global.title;
    const checkClosed = async () => {
      await page
        .getByText(/You no longer have access/)
        .waitFor({ timeout: 65000 });
      expect(await page.locator(".iy-workspace").count()).toBe(0);
      expect(await page.getByLabel("Title", { exact: true }).count()).toBe(0);
      expect(await pendingChanges(page)).toMatchObject([
        { documentId: id, input: { title: "Offline while removed" } },
      ]);
      expect(await ownerTitle()).toBe("Original title");
    };
    try {
      await installAndOpen(
        page,
        site,
        "bob",
        tracker.switchboard.url + "/d/" + ws.driveId,
      );
      await allIssues(page);
      await openIssue(page, "Original title");
      await requireOfflineFiles(page);
      const link = page.url();
      await site.network.setOffline(browser, true);
      const removal = await tracker.call(
        "mutation ($w: PHID!, $address: EthereumAddress!) {removeMember(workspaceId:$w,address:$address)}",
        { w: ws.workspaceId, address: bob.address },
        alice,
      );
      expect(removal.errors).toEqual([]);
      await page
        .getByLabel("Title", { exact: true })
        .fill("Offline while removed");
      await issueTitle(page).press("Enter");
      await page
        .getByText(/changes? not synced yet/)
        .first()
        .waitFor();
      const [saved] = await pendingChanges(page);
      expect(saved.documentId).toBe(id);
      await site.network.setOffline(browser, false);
      await reconnect(page);
      await checkClosed();
      await browser.close();
      browser = await launch(true);
      page = await browser.newPage();
      logs.push(observe(page));
      await page.goto(link);
      await checkClosed();
      expect((await pendingChanges(page))[0].actionId).toBe(saved.actionId);
      const history = (
        await tracker.switchboard.client.read.getOperations(id, {
          scopes: ["global"],
        })
      ).results;
      expect(
        history.filter(
          (op) =>
            op.action.id === saved.actionId && !op.deniedReason && !op.error,
        ),
      ).toHaveLength(0);
      await grant();
      await site.network.setOffline(browser, false);
      await reconnect(page);
      await page
        .getByLabel("Title", { exact: true })
        .waitFor({ timeout: 65000 });
      expect(page.url()).toBe(link);
      expect(await page.getByText(/You no longer have access/).count()).toBe(0);
      // A regrant can either allow the original queued action or leave a
      // retrievable refusal. It must never synthesize another action.
      await expect
        .poll(
          async () => {
            const operations = (
              await tracker.switchboard.client.read.getOperations(id, {
                scopes: ["global"],
              })
            ).results;
            const accepted = operations.filter(
              (op) =>
                op.action.id === saved.actionId &&
                !op.deniedReason &&
                !op.error,
            );
            const record = (await pendingChanges(page)).find(
              (row) => row.actionId === saved.actionId,
            );
            if (record?.refused)
              return (
                accepted.length === 0 &&
                (await ownerTitle()) === "Original title"
              );
            return (
              !record &&
              accepted.length === 1 &&
              (await ownerTitle()) === "Offline while removed"
            );
          },
          { timeout: 90000 },
        )
        .toBe(true);
    } catch (error) {
      console.error(logs.flat().slice(-8));
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  420000,
);
