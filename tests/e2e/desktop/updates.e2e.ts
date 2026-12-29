// The desktop app's updates (15 "Upgrades and version skew") in the built
// Connect the desktop host serves. The shell's own scripts run as they do in
// the window, update-notice.js and no-service-worker.js, against a stand-in
// for the shell's updater commands. The sidebar's update button stands in for
// the shell's notice, About's "Check for updates" asks the feed and installs what it
// finds, and the window runs no service worker: none of its own, and one an
// earlier build registered is dropped with its caches.
import type { Page } from "@playwright/test";
import path from "node:path";
import { t } from "../../../ui/strings/index.js";
import { projectRoot } from "../../desktop/stack.js";
import { expect, test } from "./fixture.js";
import { onboard } from "./product.js";

test.use({
  desktopOptions: { renownOnline: true, name: "updates" },
  // The config blocks workers for every other test; these check them.
  serviceWorkers: "allow",
});

const SHELL = path.join(projectRoot, "hosts/desktop/shell/src");
const SHOTS = path.join(projectRoot, ".ph/screens/updates");

const IDLE = {
  enabled: true,
  product: "Issueyard",
  current: "1.0.2",
  state: "idle",
  latest: false,
};
const AVAILABLE = {
  ...IDLE,
  state: "available",
  version: "1.0.3",
  notes:
    "- Pair agents on your own Tailscale devices\n- Preview HTML attachments live",
};

/**
 * The shell's updater commands as update.rs answers them: `update_check`
 * moves to `next` or rejects with `fail`, and while idle records whether the
 * app is the latest; `update_install` reports a download under way. A view
 * saved in sessionStorage survives a reload.
 */
function shellUpdater(arg: { initial: object; idle: object }) {
  const saved = sessionStorage.getItem("fake-update");
  const fake = {
    view: saved ? (JSON.parse(saved) as object) : arg.initial,
    next: null as object | null,
    fail: null as string | null,
    checks: 0,
    installs: 0,
  };
  const tell = (view: object) => {
    fake.view = view;
    (window as { __phUpdate?: (view: object) => void }).__phUpdate?.(view);
  };
  Object.assign(window, {
    __fakeUpdate: fake,
    __TAURI_INTERNALS__: {
      invoke(command: string) {
        if (command === "update_state") return Promise.resolve(fake.view);
        if (command === "update_check") {
          fake.checks += 1;
          const idle = (fake.view as { state: string }).state === "idle";
          if (fake.fail) {
            if (idle) tell({ ...fake.view, latest: false });
            // Tauri's invoke rejects with the command's error string.
            // oxlint-disable-next-line typescript/prefer-promise-reject-errors
            return Promise.reject(fake.fail);
          }
          if (fake.next) tell(fake.next);
          else if (idle) tell({ ...fake.view, latest: true });
          return Promise.resolve(fake.view);
        }
        if (command === "update_install") {
          fake.installs += 1;
          const { version } = fake.view as { version: string };
          tell({
            ...arg.idle,
            state: "downloading",
            version,
            received: 30,
            total: 40,
          });
          return Promise.resolve();
        }
        return Promise.reject(new Error(`no command ${command}`));
      },
    },
  });
}

type Fake = {
  view: object;
  next: object | null;
  fail: string | null;
  checks: number;
  installs: number;
};

const fake = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __fakeUpdate: Fake }).__fakeUpdate,
  );

/** Whether the shell's own notice draws anything (its root is closed). */
const shellNoticeHeight = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector("[data-ph-update]")?.getBoundingClientRect()
        .height ?? 0,
  );

const serviceWorkerState = (page: Page) =>
  page.evaluate(async () => ({
    registrations: (await navigator.serviceWorker.getRegistrations()).length,
    controlled: Boolean(navigator.serviceWorker.controller),
    caches: (await caches.keys()).length,
  }));

// Its own stack and a fresh install: too long for CI's two minutes (AGENTS.md);
// app.test.ts keeps the worker's switch in CI.
test("the desktop window's updates", { tag: "@slow" }, async ({ page }) => {
  await onboard(page, "owner", "Acme");

  await test.step("Connect registers no service worker", async () => {
    const config = (await (
      await page.request.get("/powerhouse.config.json")
    ).json()) as { connect: { app: { offline: boolean } } };
    expect(config.connect.app.offline).toBe(false);
    await page.reload();
    await expect(page.getByText(t("project.first.title"))).toBeVisible();
    // Connect registers its worker on mount when offline is on.
    await page.waitForTimeout(2_000);
    expect(await serviceWorkerState(page)).toEqual({
      registrations: 0,
      controlled: false,
      caches: 0,
    });
  });

  await test.step("a worker an earlier build left goes, with its caches, and the window reloads once", async () => {
    // What 1.0.2 left: Connect's worker, controlling the window (it claims
    // the clients it activates for), its precache full.
    await page.evaluate(async () => {
      const registration =
        await navigator.serviceWorker.register("/service-worker.js");
      const worker =
        registration.installing ?? registration.waiting ?? registration.active;
      if (worker && worker.state !== "activated")
        await new Promise<void>((done) =>
          worker.addEventListener("statechange", () => {
            if (worker.state === "activated") done();
          }),
        );
    });
    await expect
      .poll(async () => (await serviceWorkerState(page)).controlled)
      .toBe(true);
    expect((await serviceWorkerState(page)).caches).toBeGreaterThan(0);
    // The new shell's script, from the window's next start.
    await page.addInitScript({
      path: path.join(SHELL, "no-service-worker.js"),
    });
    // The script reloads before the first page's load event, so this counts
    // the pages the window opened.
    let pages = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) pages += 1;
    });
    await page.reload();
    // The first document can still be running its initialization script.
    // Reading its worker state mid-reload would query a discarded context.
    await expect
      .poll(
        async () => {
          if (pages !== 2) return;
          await page.waitForLoadState("load");
          return serviceWorkerState(page);
        },
        { timeout: 30_000 },
      )
      .toEqual({ registrations: 0, controlled: false, caches: 0 });
    await expect(page.getByText(t("project.first.title"))).toBeVisible();
    expect(pages).toBe(2);
    await expect(
      page.getByText("A new version of Connect is available."),
    ).toHaveCount(0);
  });

  // The shell's update scripts, as the window loads them, from here on.
  await page.addInitScript(shellUpdater, { initial: AVAILABLE, idle: IDLE });
  await page.addInitScript({ path: path.join(SHELL, "update-notice.js") });

  await test.step("the sidebar's update button replaces the shell's notice, lists the notes and updates", async () => {
    await page.goto("/acme");
    const button = page.getByRole("button", {
      name: t("update.button.available", {
        product: "Issueyard",
        version: "1.0.3",
      }),
    });
    await expect(button).toBeVisible();
    expect(await shellNoticeHeight(page)).toBe(0);
    await button.hover();
    const details = page.getByRole("dialog");
    await expect(
      details.getByText(
        t("update.available.title", { product: "Issueyard", version: "1.0.3" }),
      ),
    ).toBeVisible();
    await expect(
      details
        .getByRole("list", { name: t("update.button.notes") })
        .getByRole("listitem"),
    ).toHaveText([
      "Pair agents on your own Tailscale devices",
      "Preview HTML attachments live",
    ]);
    for (const theme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator("html")).toHaveClass(
        theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      // The buttons' colours ease to the new theme.
      await page.waitForTimeout(300);
      await page.screenshot({
        animations: "disabled",
        path: path.join(SHOTS, `sidebar-available-${theme}.png`),
      });
    }
    await button.click();
    await expect(
      page.getByRole("button", {
        name: t("update.downloading.percent", { percent: 75 }),
      }),
    ).toBeVisible();
    expect((await fake(page)).installs).toBe(1);
    expect(await shellNoticeHeight(page)).toBe(0);
    await page.screenshot({
      animations: "disabled",
      path: path.join(SHOTS, "sidebar-downloading-light.png"),
    });
  });

  await test.step("About checks, says when there's nothing or no feed, and installs what it finds", async () => {
    await page.evaluate(
      (idle) => sessionStorage.setItem("fake-update", JSON.stringify(idle)),
      IDLE,
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/acme/settings/about");
    const check = page
      .getByRole("main")
      .getByRole("button", { name: t("update.about.check") });
    await expect(page.getByText(t("update.about.unknown"))).toBeVisible();
    await page
      .getByRole("main")
      .screenshot({ path: path.join(SHOTS, "about-idle.png") });

    await check.click();
    await expect(page.getByText(t("update.about.current"))).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __fakeUpdate: Fake }).__fakeUpdate.fail =
        "error sending request";
    });
    await check.click();
    await expect(page.getByText(t("update.about.unreachable"))).toBeVisible();
    await page
      .getByRole("main")
      .screenshot({ path: path.join(SHOTS, "about-unreachable.png") });

    await page.evaluate((next) => {
      const fake = (window as unknown as { __fakeUpdate: Fake }).__fakeUpdate;
      fake.fail = null;
      fake.next = next;
    }, AVAILABLE);
    await check.click();
    await expect(
      page.getByText(
        t("update.about.available", {
          product: "Issueyard",
          version: "1.0.3",
        }),
      ),
    ).toBeVisible();
    await page
      .getByRole("main")
      .screenshot({ path: path.join(SHOTS, "about-available.png") });
    await page
      .getByRole("main")
      .getByRole("button", { name: t("update.about.install") })
      .click();
    await expect(
      page.getByRole("progressbar", {
        name: t("update.downloading.percent", { percent: 75 }),
      }),
    ).toBeVisible();
    expect((await fake(page)).installs).toBe(1);
    await page
      .getByRole("main")
      .screenshot({ path: path.join(SHOTS, "about-downloading.png") });
  });
});
