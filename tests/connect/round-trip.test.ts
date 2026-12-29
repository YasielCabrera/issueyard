/** @module-tag slow */
import {
  allIssues,
  openIssue,
  closePanel,
  createIssue,
  checkWorkspace,
  issuePanelAppearance,
  renameIssue,
} from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import type { IReactorClient } from "@powerhousedao/reactor";
import type { DocumentOf } from "document-model";
import { expect, it } from "vitest";
import type { Issue } from "../../document-models/issue/index.js";
import {
  localTitle,
  localTitleIds,
  signInToApp,
  inviteMember,
} from "./member.js";
import { createInBrowser } from "./create-in-browser.js";
import { startTracker } from "../harness/tracker/index.js";
import { startDesktopStack, type DesktopStack } from "../desktop/stack.js";
import { seededDesktop } from "../desktop/seeded-desktop.js";
import {
  readOperations,
  switchboardSyncManager,
} from "../harness/two-reactors/index.js";
import { ATTACH, DETACH, callIndex } from "../api/replica-support.js";
import {
  packFixture,
  serveConnect,
  observe,
  addDrive,
  installAndOpen,
  reconnect,
  requireOfflineFiles,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
const extended = process.env.ISSUEYARD_CONNECT_SOAK === "1";
const creations = extended ? 100 : 3;
const add = `mutation ($input: MembershipInput!) { addMembership(input: $input) { memberships { workspaceId } } }`;

const title = (page: Page) => page.getByLabel("Title", { exact: true }).first();

// Compare the original actions, even when a peer has replayed a signed
// operation at a second revision while integrating another user's changes.
async function creationOn(page: Page, issueId: string) {
  return page.evaluate(async (id) => {
    const { read } = (
      window as unknown as { ph: { reactorClient: IReactorClient } }
    ).ph.reactorClient;
    const [doc, edges, ops] = await Promise.all([
      read.get<DocumentOf<typeof Issue>>(id),
      read.getIncomingRelationshipEdges(id),
      read.getOperations(id, { scopes: ["global"] }),
    ]);
    const ids = (type: string) => [
      ...new Set(
        ops.results
          .filter(
            (op) => op.action.type === type && !op.error && !op.deniedReason,
          )
          .map((op) => op.action.id),
      ),
    ];
    const state = doc.state.global;
    return {
      title: state.title,
      number: state.number,
      drives: edges.results.map((edge) => edge.sourceId),
      initializations: ids("INIT_ISSUE"),
      assignments: ids("ASSIGN_NUMBER"),
    };
  }, issueId);
}

it.skipIf(!host)(
  "round-trips a member's edits between the installed editor, standalone and a separate desktop",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-round-trip-"));
    const archive = packFixture(join(tmp, "npm"));
    const tracker = await startTracker();
    const alice = await tracker.identity("alice");
    const bob = await tracker.identity("bob");
    tracker.renown.account("alice");
    tracker.renown.account("bob");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      bob,
    );
    const home = {
      homeUrl: tracker.switchboard.url,
      appKey: info.data!.serverInfo.appKey,
    };
    const config = { renown: tracker.renown.url, home };
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive,
      ...config,
    });
    const standalone = await serveConnect({
      site: resolve(".ph/connect-build/dist"),
      ...config,
    });
    const start = (name: string) =>
      chromium.launchPersistentContext(join(tmp, name), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...(name === "connect" ? site.network.profile() : {}),
      });
    const browsers = await Promise.all(
      ["connect", "cloud", "desktop"].map(start),
    );
    const pages = await Promise.all(browsers.map((b) => b.newPage()));
    const logs = pages.map(observe);
    const [drive, cloud, desktop] = pages;
    let stack: DesktopStack | undefined;
    const state = async (id: string) =>
      (
        (await tracker.switchboard.client.read.get(id)).state as unknown as {
          global: {
            title: string;
            number: number;
            comments: { body: string }[];
          };
        }
      ).global;
    const setup = async (slug: string, installed: boolean) => {
      const session = await start("owner-" + slug);
      const page = await session.newPage();
      const log = observe(page);
      let created: Awaited<ReturnType<typeof createInBrowser>>;
      try {
        created = await createInBrowser(
          page,
          tracker,
          installed ? site : standalone,
          slug,
          installed,
        );
      } catch (error) {
        console.error(
          "Creating " + slug,
          await page
            .locator("body")
            .innerText({ timeout: 2000 })
            .catch(() => ""),
          log.slice(-8),
        );
        throw error;
      } finally {
        await session.close();
      }
      const { ws, id } = created;
      await inviteMember(tracker, ws.workspaceId, alice, bob);
      await expect
        .poll(async () => (await state(id)).number, { timeout: 30000 })
        .toBe(1);
      return { ws, id };
    };
    const output: string[] = [];
    try {
      const { ws, id } = await setup("south", false);
      const north = await setup("north", true);
      expect(north.ws.driveId).not.toBe(ws.driveId);
      expect(north.ws.workspaceId).not.toBe(ws.workspaceId);
      const history = (issue: string) =>
        readOperations(tracker.switchboard.client, issue);
      const northHistory = await history(north.id);
      const input = {
        workspaceId: ws.workspaceId,
        driveId: ws.driveId,
        slug: ws.slug,
        name: ws.slug,
        ownerUrl: home.homeUrl,
      };
      const register = async (url: string) => {
        const created = await callIndex(
          { url },
          bob,
          "mutation {createAccount {address}}",
        );
        expect(created.errors).toBeUndefined();
        expect(
          (await callIndex({ url }, bob, add, { input })).errors,
        ).toBeUndefined();
      };
      await register(home.homeUrl);
      const startStack = () =>
        startDesktopStack({
          dataDir: join(tmp, "switchboard"),
          renownUrl: tracker.renown.url,
          switchboardPort: 18977,
          connectPort: 18978,
          onOutput: (s) => {
            output.push(s.slice(-500));
            if (output.length > 16) output.shift();
          },
        });
      stack = await startStack();
      const seeded = seededDesktop({
        renown: () => tracker.renown,
        owner: () => bob,
      });
      await seeded.claimAndDelegate(stack);
      await register(stack.switchboardUrl);
      const attached = await callIndex(
        { url: stack.switchboardUrl },
        bob,
        ATTACH,
        { ownerUrl: home.homeUrl, driveId: ws.driveId },
      );
      expect(attached.errors).toBeUndefined();
      await installAndOpen(
        drive,
        site,
        "bob",
        home.homeUrl + "/d/" + ws.driveId,
      );
      await allIssues(drive);
      await drive
        .locator('[data-slot="shell-content"] main')
        .getByText("Only in south")
        .waitFor({ timeout: 35000 })
        .catch(async (error: unknown) => {
          console.error(
            "root state",
            await drive.evaluate(
              async (ids) => {
                const client = (
                  window as unknown as {
                    ph: {
                      reactorClient: {
                        read: {
                          get(
                            id: string,
                          ): Promise<{ header: { documentType: string } }>;
                        };
                      };
                    };
                  }
                ).ph.reactorClient;
                return Promise.all(
                  ids.map((id) =>
                    client.read
                      .get(id)
                      .then((d) => d.header.documentType)
                      .catch((e) => String(e)),
                  ),
                );
              },
              [ws.driveId, ws.workspaceId, ...Object.values(ws.rosters), id],
            ),
          );
          throw error;
        });
      await requireOfflineFiles(drive);
      await signInToApp(cloud, standalone.origin, "bob");
      await signInToApp(desktop, stack.connectUrl, "bob");
      async function converges(value: string) {
        await expect
          .poll(async () => (await state(id)).title, { timeout: 60000 })
          .toBe(value);
        for (const page of pages) {
          await expect
            .poll(() => localTitle(page, id), { timeout: 60000 })
            .toBe(value);
          expect(await localTitle(page, north.id)).toBeUndefined();
        }
        expect((await state(north.id)).title).toBe("Only in north");
      }
      await converges("Only in south");
      const [installedBoard, webBoard, desktopBoard] = await Promise.all([
        checkWorkspace(drive, true),
        checkWorkspace(cloud),
        checkWorkspace(desktop),
      ]);
      expect(installedBoard).toEqual(desktopBoard);
      expect(webBoard).toEqual(desktopBoard);
      await Promise.all(pages.map((page) => openIssue(page, "Only in south")));
      const [installedPanel, webPanel, desktopPanel] = await Promise.all(
        pages.map(issuePanelAppearance),
      );
      expect(installedPanel).toEqual(desktopPanel);
      expect(webPanel).toEqual(desktopPanel);
      await renameIssue(drive, "From installed app");
      await converges("From installed app");
      await renameIssue(cloud, "From standalone");
      await converges("From standalone");
      await renameIssue(desktop, "From desktop");
      await converges("From desktop");
      const offlineIssues = new Map<
        string,
        Awaited<ReturnType<typeof creationOn>>
      >();
      // Each reconnect must deliver a new child without needing a later edit
      // to wake the queue. Repeat on the same channels and numbering stream.
      for (let i = 0; i < creations; i++) {
        const number = i + 2;
        const wanted = "Created while offline " + number;
        await site.network.setOffline(browsers[0], true);
        await closePanel(drive);
        await createIssue(drive, wanted);
        const created = new URL(drive.url()).searchParams.get("iyIssue")!;
        expect(created).toBeTruthy();
        expect(await localTitle(cloud, created)).toBeUndefined();
        expect(await state(created).catch(() => undefined)).toBeUndefined();
        const reconnect = Date.now();
        await site.network.setOffline(browsers[0], false);
        await expect
          .poll(
            async () => (await state(created).catch(() => undefined))?.number,
            { timeout: 60000 },
          )
          .toBe(number);
        const numberedMs = Date.now() - reconnect;
        expect(offlineIssues.has(created)).toBe(false);
        const observed = await Promise.all(
          pages.map(async (page) => {
            await expect
              .poll(() => localTitle(page, created), { timeout: 60000 })
              .toBe(wanted);
            return Date.now() - reconnect;
          }),
        );
        if (extended) {
          const [connectMs, standaloneMs, desktopMs] = observed;
          console.log("Offline issue observed", {
            number,
            numberedMs,
            connectMs,
            standaloneMs,
            desktopMs,
          });
        }
        const ops = await history(created);
        const init = ops.filter((op) => op.type === "INIT_ISSUE");
        const assignment = ops.filter((op) => op.type === "ASSIGN_NUMBER");
        expect(init).toMatchObject([
          { signerAddress: bob.address.toLowerCase() },
        ]);
        expect(assignment).toHaveLength(1);
        offlineIssues.set(created, {
          title: wanted,
          number,
          drives: [ws.driveId],
          initializations: [init[0].actionId],
          assignments: [assignment[0].actionId],
        });
        await converges("From desktop");
        expect(await history(north.id)).toEqual(northHistory);
      }

      // A disconnect pauses the channel while keeping the local drive, the
      // membership, the cursor and the unacknowledged operation log.
      const local = { url: stack.switchboardUrl };
      expect(
        (await callIndex(local, bob, DETACH, { driveId: ws.driveId })).data,
      ).toEqual({ detachReplica: true });
      const queued = "Held on desktop";
      await title(desktop).fill(queued);
      await title(desktop).press("Enter");
      await expect
        .poll(() => localTitle(desktop, id), { timeout: 12000 })
        .toBe(queued);
      await cloud
        .getByPlaceholder("Leave a comment…")
        .fill("Meanwhile in cloud");
      await cloud.getByRole("button", { name: "Comment", exact: true }).click();
      await expect
        .poll(async () => (await state(id)).comments.map((c) => c.body), {
          timeout: 45000,
        })
        .toContain("Meanwhile in cloud");
      expect((await state(id)).title).toBe("From desktop");
      const desktopLink = desktop.url();
      await desktop.goto("about:blank");
      await stack.stop();
      stack = undefined;
      stack = await startStack();
      await desktop.goto(desktopLink);
      await expect
        .poll(() => localTitle(desktop, id), { timeout: 35000 })
        .toBe(queued);
      expect((await state(id)).title).toBe("From desktop");
      expect(
        (
          await callIndex(local, bob, ATTACH, {
            ownerUrl: home.homeUrl,
            driveId: ws.driveId,
          })
        ).errors,
      ).toBeUndefined();
      await converges(queued);
      expect(offlineIssues.size).toBe(creations);
      for (const [created, proof] of offlineIssues) {
        await Promise.all(
          pages.map(async (page) => {
            await expect
              .poll(() => creationOn(page, created), { timeout: 60000 })
              .toEqual(proof);
          }),
        );
      }
      expect(
        (await state(id)).comments.filter(
          (c) => c.body === "Meanwhile in cloud",
        ),
      ).toHaveLength(1);
      const after = await history(id);
      expect(
        new Set(
          after
            .filter((op) => op.type === "SET_TITLE")
            .map((op) => op.actionId),
        ).size,
      ).toBe(4);
      expect(
        after
          .filter((op) => ["SET_TITLE", "ADD_COMMENT"].includes(op.type))
          .every((op) => op.signerAddress === bob.address.toLowerCase()),
      ).toBe(true);
      expect(await history(north.id)).toEqual(northHistory);

      // Two signed edits from the same revision. Hold the earlier edit
      // offline until the later one has reached both the desktop and owner.
      const offlineTitle = "Earlier change in Connect";
      const laterTitle = "Later change in standalone";
      await drive.goto(
        site.origin +
          "/d/" +
          encodeURIComponent(ws.driveId) +
          "?iyIssue=" +
          encodeURIComponent(id),
      );
      await expect
        .poll(() => title(drive).inputValue({ timeout: 2000 }), {
          timeout: 25000,
        })
        .toBe(queued);
      await requireOfflineFiles(drive);
      await site.network.setOffline(browsers[0], true);
      await title(drive).fill(offlineTitle);
      await title(drive).press("Enter");
      await expect
        .poll(() => localTitle(drive, id), { timeout: 20000 })
        .toBe(offlineTitle);
      const held = await localTitleIds(drive, id);
      expect(held).toHaveLength(5);
      await title(cloud).fill(laterTitle);
      await title(cloud).press("Enter");
      await expect
        .poll(() => localTitle(desktop, id), { timeout: 60000 })
        .toBe(laterTitle);
      expect((await state(id)).title).toBe(laterTitle);
      const online = await localTitleIds(cloud, id);
      expect(online).toHaveLength(5);
      const merged = [...new Set([...held, ...online])].sort();
      expect(merged).toHaveLength(6);
      await drive.reload();
      await expect
        .poll(() => localTitle(drive, id), { timeout: 30000 })
        .toBe(offlineTitle);
      await site.network.setOffline(browsers[0], false);
      await reconnect(drive);
      const acceptedTitles = async () =>
        [
          ...new Set(
            (await history(id))
              .filter(
                (op) =>
                  op.type === "SET_TITLE" &&
                  !op.error &&
                  op.signerAddress === bob.address.toLowerCase(),
              )
              .map((op) => op.actionId),
          ),
        ].sort();
      await expect.poll(acceptedTitles, { timeout: 60000 }).toEqual(merged);
      await converges(laterTitle);
      for (const page of pages) {
        await expect
          .poll(() => localTitleIds(page, id), { timeout: 60000 })
          .toEqual(merged);
      }
      const mergedHistory = await history(id);
      expect(await history(north.id)).toEqual(northHistory);

      // Use the normal entry points to add the second organization. Both
      // drives have APP-1 and the browser profiles already have South.
      const northDrive = home.homeUrl + "/d/" + north.ws.driveId;
      await addDrive(drive, site, northDrive);
      await expect
        .poll(() => localTitle(drive, north.id), { timeout: 45000 })
        .toBe("Only in north");
      expect(await localTitle(drive, id)).toBe(laterTitle);
      for (const [page, link] of [
        [cloud, standalone.origin + "/w/join"],
        [desktop, stack.connectUrl + "/w/join"],
      ] as const) {
        await page.goto(link);
        await page.getByLabel("Workspace or server address").fill(northDrive);
        expect(await page.getByLabel("Server key").count()).toBe(0);
        await page.getByRole("button", { name: "Find workspaces" }).click();
        const approve = page.getByRole("button", {
          name: "Approve connection",
        });
        const northChoice = page
          .locator(".iy-choice")
          .getByText("north", { exact: true });
        await approve.or(northChoice).waitFor();
        if (await approve.isVisible()) {
          expect(page).toBe(desktop);
          await approve.click();
        }
        await page
          .locator(".iy-choice")
          .getByText("north", { exact: true })
          .click();
        await expect
          .poll(() => localTitle(page, north.id), { timeout: 45000 })
          .toBe("Only in north");
        expect(await localTitle(page, id)).toBe(laterTitle);
      }
      await allIssues(drive);
      await openIssue(drive, "Only in north");
      expect(new URL(drive.url()).searchParams.get("iyIssue")).toBe(north.id);
      expect(
        await drive
          .locator('[data-slot="shell-content"] main')
          .getByText(laterTitle)
          .count(),
      ).toBe(0);
      await title(drive).fill("North with both drives");
      await title(drive).press("Enter");
      for (const page of pages)
        await expect
          .poll(() => localTitle(page, north.id), { timeout: 60000 })
          .toBe("North with both drives");
      await drive.goto(
        site.origin +
          "/d/" +
          encodeURIComponent(ws.driveId) +
          "?iyIssue=" +
          encodeURIComponent(id),
      );
      await expect
        .poll(() => title(drive).inputValue({ timeout: 2000 }), {
          timeout: 25000,
        })
        .toBe(laterTitle);
      expect(
        await drive
          .locator('[data-slot="shell-content"] main')
          .getByText("North with both drives")
          .count(),
      ).toBe(0);
      expect((await state(north.id)).number).toBe(1);
      expect(await history(id)).toEqual(mergedHistory);
    } catch (error) {
      const inspect = await drive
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
        .catch(() => null);
      console.error("sync", JSON.stringify(inspect).slice(0, 2600));
      const remotes = await switchboardSyncManager(tracker.switchboard)
        .inspectRemotes()
        .catch(() => []);
      console.error(
        "owner cursors and pending operations",
        remotes.map(
          ({ remoteId, inboxCursor, outboxCursor, mailboxDepths }) => ({
            remoteId,
            inboxCursor,
            outboxCursor,
            mailboxDepths,
          }),
        ),
      );
      for (const [i, page] of pages.entries())
        console.error(
          "client",
          i,
          new URL(page.url()).pathname,
          await page
            .locator("body")
            .innerText({ timeout: 1000 })
            .catch(() => ""),
          logs[i].slice(-7),
        );
      console.error("desktop", output.slice(-8));
      throw error;
    } finally {
      await Promise.all(browsers.map((b) => b.close()));
      await stack?.stop();
      await site.stop();
      await standalone.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  // Leave the per-operation deadlines intact for the longer run.
  extended ? 900_000 : 360_000,
);
