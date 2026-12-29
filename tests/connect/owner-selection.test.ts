/** @module-tag slow */
import { allIssues } from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { RenownDouble } from "../harness/renown/index.js";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker, type Tracker } from "../harness/tracker/index.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { inviteMember, localTitle, signInToApp } from "./member.js";
import {
  addDrive,
  installAndOpen,
  observe,
  packFixture,
  reconnect,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
const slug = "acme";
const links =
  "{ account { memberships { workspaceId driveId ownerUrl leftAt } } }";

async function seed(tracker: Tracker, title: string) {
  const alice = await tracker.identity("alice");
  const bob = await tracker.identity("bob");
  const ws = await tracker.createWorkspace(alice, slug);
  const project = await tracker.createProject(alice, ws, "APP");
  const id = await tracker.createIssue(ws, project, title);
  // Grant access after several existing issues. The new member's worker
  // can read a document before Connect has listed its containing drive.
  await tracker.createIssue(ws, project, title + " follow-up");
  await tracker.createIssue(ws, project, title + " review");
  await inviteMember(tracker, ws.workspaceId, alice, bob);
  const { client, url } = tracker.switchboard;
  const issue = async () => (await client.read.get(id)).state;
  await expect
    .poll(issue, { timeout: 30000 })
    .toMatchObject({ global: { title, number: 1 } });
  const history = () => readOperations(client, id);
  const server = await tracker.call<{ serverInfo: { appKey: string } }>(
    "{ serverInfo { appKey } }",
    {},
    bob,
  );
  expect(server.errors).toEqual([]);
  return {
    home: { homeUrl: url, appKey: server.data!.serverInfo.appKey },
    membership: {
      workspaceId: ws.workspaceId,
      driveId: ws.driveId,
      ownerUrl: url,
      leftAt: null,
    },
    id,
    title,
    issue,
    history,
  };
}

it.skipIf(!host)(
  "keeps same-slug organizations and APP-1 separate across two owners and a browser restart",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-owners-"));
    const renown = await RenownDouble.start();
    try {
      renown.account("alice");
      renown.account("bob");
      const dataDir = mkdtempSync(join(tmp, "owner-"));
      const second = await startTracker({
        dataDir,
        renown,
        signInAs: "second-owner",
      });
      let seeded: Awaited<ReturnType<typeof seed>>;
      try {
        seeded = await seed(second, "Issue at second owner");
      } finally {
        await second.stop();
      }
      const worker = new Worker(join(import.meta.dirname, "reopen-owner.ts"), {
        workerData: {
          dataDir,
          port: second.switchboard.port,
          renownUrl: renown.url,
          id: seeded.id,
        },
        execArgv: [],
      });
      async function receive<T>(op?: string): Promise<T> {
        const response = once(worker, "message", {
          signal: AbortSignal.timeout(90000),
        });
        if (op) worker.postMessage(op);
        return (await response)[0] as T;
      }
      try {
        const running = await receive<string>();
        const first = await startTracker({ renown });
        const sites: Awaited<ReturnType<typeof serveConnect>>[] = [];
        try {
          const a = await seed(first, "Issue at first owner");
          expect(running).toBe(seeded.home.appKey);
          const b = {
            ...seeded,
            issue: () => receive("issue"),
            history: () =>
              receive<Awaited<ReturnType<typeof readOperations>>>("history"),
          };
          expect(a.home.appKey).not.toBe(b.home.appKey);
          expect(a.membership.driveId).not.toBe(b.membership.driveId);
          const before = await a.history();
          const bob = await first.identity("bob");
          const created = await first.call(
            "mutation { createAccount { address } }",
            {},
            bob,
          );
          expect(created.errors).toEqual([]);
          const registered = await first.call(
            "mutation ($input: MembershipInput!) { addMembership(input:$input) { address } }",
            {
              input: {
                workspaceId: a.membership.workspaceId,
                driveId: a.membership.driveId,
                slug,
                name: slug,
                ownerUrl: a.home.homeUrl,
              },
            },
            bob,
          );
          expect(registered.errors).toEqual([]);

          // Both origins serve the same models and accept the same Renown wallet.
          // The account home stays at the first owner throughout.
          const config = {
            home: a.home,
            otherOwners: [b.home.homeUrl],
            renown: renown.url,
          };
          const installed = await serveConnect({
            ...config,
            site: resolve(host!, ".ph/connect-build/dist"),
            archive: packFixture(join(tmp, "npm")),
          });
          sites.push(installed);
          const standalone = await serveConnect({
            ...config,
            site: resolve(".ph/connect-build/dist"),
          });
          sites.push(standalone);

          for (const site of sites) {
            const embedded = site === installed;
            const start = (offline = false) =>
              chromium.launchPersistentContext(
                join(tmp, embedded ? "installed" : "standalone"),
                {
                  headless: true,
                  channel: "chromium",
                  serviceWorkers: "allow",
                  ...site.network.profile(offline),
                },
              );
            let browser = await start();
            let page = await browser.newPage();
            let output = observe(page);
            const firstTitle = (page: Page) =>
              page.getByText(a.title, { exact: true }).first();
            const secondTitle = (page: Page) =>
              page.getByText(b.title, { exact: true }).first();
            const choice = (id: string) =>
              page.locator(".iy-choice").filter({ hasText: id });
            try {
              if (embedded) {
                await installAndOpen(
                  page,
                  site,
                  "bob",
                  a.home.homeUrl + "/d/" + a.membership.driveId,
                );
                await allIssues(page);
              } else {
                await signInToApp(page, site.origin, "bob");
              }
              await firstTitle(page).waitFor({ timeout: 45000 });
              await expect
                .poll(() => localTitle(page, a.id), { timeout: 45000 })
                .toBe(a.title);
              await requireOfflineFiles(page);
              const addressOf = (driveId: string) => {
                const url = new URL(page.url());
                if (embedded) url.pathname = "/d/" + driveId;
                return url.href;
              };

              const secondDrive = b.home.homeUrl + "/d/" + b.membership.driveId;
              const approve = page.getByRole("button", {
                name: "Approve connection",
              });
              if (embedded) {
                // The first owner is this Connect's configured home. The
                // second one has to be approved inside its own drive.
                expect(await approve.count()).toBe(0);
                await addDrive(page, site, secondDrive);
                await approve.waitFor();
                await page.getByText(b.home.homeUrl, { exact: true }).waitFor();
                expect(await page.locator(".iy-workspace").count()).toBe(0);
                await approve.click();
              } else {
                await page.goto(site.origin + "/w/join");
                const address = page.getByLabel("Workspace or server address");
                const key = page.getByLabel("Server key");
                const find = page.getByRole("button", {
                  name: "Find workspaces",
                });
                await address.fill(secondDrive);
                expect(await key.count()).toBe(0);
                await find.click();
                await approve.waitFor();
                await page.getByText(b.home.homeUrl, { exact: true }).waitFor();
                await page
                  .getByRole("button", { name: "Cancel", exact: true })
                  .click();
                expect(await address.inputValue()).toBe(secondDrive);
                expect(site.network.sentAuthorizationTo(b.home.homeUrl)).toBe(
                  false,
                );
                await page
                  .getByRole("button", {
                    name: "Check the server’s key (advanced)",
                  })
                  .click();
                await key.fill(a.home.appKey);
                await find.click();
                await page.getByText(/key isn’t the one/).waitFor();
                expect(site.network.sentAuthorizationTo(b.home.homeUrl)).toBe(
                  false,
                );
                await page
                  .getByRole("button", {
                    name: "Check the server’s key (advanced)",
                  })
                  .click();
                expect(await key.count()).toBe(0);
                await find.click();
                await approve.click();
                await choice(b.membership.driveId).waitFor();
                await page
                  .getByRole("button", { name: "Change server" })
                  .click();
                await find.click();
                await choice(b.membership.driveId).waitFor();
                expect(await approve.count()).toBe(0);
                await choice(b.membership.driveId).click();
              }
              expect(site.network.sentAuthorizationTo(b.home.homeUrl)).toBe(
                true,
              );
              if (!embedded) {
                // The workspace opens on My issues. Bob has no assignments.
                await page.waitForURL("**/~" + b.membership.driveId + "/**");
                await page
                  .getByText("All issues", { exact: true })
                  .first()
                  .click();
              } else await allIssues(page);
              await secondTitle(page).waitFor({ timeout: 45000 });
              await expect
                .poll(() => localTitle(page, b.id), { timeout: 45000 })
                .toBe(b.title);
              expect(await localTitle(page, a.id)).toBe(a.title);
              expect(await firstTitle(page).count()).toBe(0);
              const linked = addressOf(b.membership.driveId);
              if (embedded) {
                // Connect turns both addresses into /d/acme, which opens the
                // newer drive. The first one stays synced but out of reach.
                await page.goto(linked);
              } else {
                // An old link does not contain a drive ID. Neither owner wins.
                await page.goto(site.origin + "/acme/issue/APP-1");
                const select = (id: string) =>
                  page.getByRole("link").filter({ hasText: id });
                await select(a.membership.driveId).waitFor();
                expect(
                  await page.getByLabel("Title", { exact: true }).count(),
                ).toBe(0);
                await select(b.membership.driveId).click();
                await page
                  .getByText("All issues", { exact: true })
                  .first()
                  .click();
              }
              await secondTitle(page).waitFor();
              // Offline, Connect opens only the addresses it loaded before.
              if (!embedded) await page.goto(linked);
              await secondTitle(page).waitFor();
              await browser.close();

              browser = await start(true);
              page = await browser.newPage();
              output = observe(page);
              await page.goto(linked);
              await secondTitle(page).click({ timeout: 45000 });
              const title = page.getByLabel("Title", { exact: true }).first();
              await expect
                .poll(() => title.inputValue({ timeout: 2000 }))
                .toBe(b.title);
              if (!embedded) {
                await title.fill("Edited at second owner");
                await title.press("Enter");
                await expect
                  .poll(() => localTitle(page, b.id), { timeout: 30000 })
                  .toBe("Edited at second owner");
                expect(await b.issue()).toMatchObject({
                  global: { title: b.title },
                });
                await site.network.setOffline(browser, false);
                await reconnect(page);
                await expect.poll(b.issue, { timeout: 90000 }).toMatchObject({
                  global: { title: "Edited at second owner", number: 1 },
                });
              }
              expect(await localTitle(page, a.id)).toBe(a.title);
            } catch (error) {
              console.error(
                "Selecting organization",
                new URL(page.url()).pathname,
                await page
                  .locator("body")
                  .innerText({ timeout: 2000 })
                  .catch(() => ""),
                output.slice(-10),
              );
              throw error;
            } finally {
              await browser.close();
            }
          }
          expect(await a.history()).toEqual(before);
          const registry = await first.call<{
            account: { memberships: unknown[] };
          }>(links, {}, bob);
          expect(registry.errors).toEqual([]);
          expect(registry.data!.account.memberships).toHaveLength(2);
          expect(registry.data!.account.memberships).toEqual(
            expect.arrayContaining([a.membership, b.membership]),
          );
          expect(
            (await b.history())
              .filter((op) => op.type === "SET_TITLE")
              .map((op) => op.signerAddress),
          ).toEqual([bob.address.toLowerCase()]);
        } finally {
          await Promise.all(sites.map((site) => site.stop()));
          await first.stop();
        }
      } finally {
        try {
          if (worker.threadId !== -1) await receive("stop");
        } finally {
          await worker.terminate();
        }
      }
    } finally {
      await renown.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  600_000,
);
