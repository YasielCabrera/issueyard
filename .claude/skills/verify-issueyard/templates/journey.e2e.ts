// A verification journey: the owner's first run, a workspace and project made
// through the screens, and one issue created from the header, proved on
// screen and on the Switchboard. Replace the steps after onboarding with the
// feature's recipe from features/; keep a second view and a stored-state read.
//
// Paths are relative to .verify/<run-id>/ (two levels below the repo root).
import { t } from "../../ui/strings/index.js";
import { expect, test } from "../../tests/e2e/desktop/fixture.js";
import {
  firstProject,
  newIssue,
  onboard,
  openNewIssue,
} from "../../tests/e2e/desktop/product.js";
import { graphql } from "../../tests/e2e/desktop/world.js";

const TITLE = "Verify the journey harness";

test("owner creates an issue in a new workspace", async ({
  page,
  desktop,
}, testInfo) => {
  // Waits for finite animations (the issue panel slides in) so a screenshot
  // shows the settled screen; spinners loop forever and are skipped.
  const shot = async (name: string) => {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  };

  await onboard(page, "owner", "Acme");
  await shot("01-workspace-created");

  await firstProject(page, "Issueyard", "IY");
  await shot("02-project-created");

  await openNewIssue(page);
  await shot("03-new-issue-dialog");
  await newIssue(page, TITLE);

  // The toast carries the key the Switchboard's allocator assigned.
  const key = page
    .locator("[data-created-toast]")
    .last()
    .locator("[data-issue-key^=IY-]")
    .first();
  await expect(key).toHaveAttribute("data-issue-key", /^IY-\d+$/);
  const issueKey = (await key.getAttribute("data-issue-key"))!;
  await shot("04-issue-numbered");

  // Second view: reopen the issue by its URL.
  await page.goto(`/acme/IY?issue=${issueKey}`);
  const panel = page.locator("[data-slot=issue-panel]");
  await expect(
    panel.locator(`[data-issue-key=${issueKey}]`).first(),
  ).toBeVisible();
  await expect(panel.getByLabel(t("issue.title"), { exact: true })).toHaveValue(
    TITLE,
  );
  await shot("05-issue-reopened");

  // Side effect: the issue reached the Switchboard. Its id comes from
  // Connect's reactor, its stored state from the Switchboard as the owner.
  const id = await page.evaluate(async (title) => {
    type Found = {
      results: {
        header: { id: string };
        state: { global: { title: string } };
      }[];
    };
    const client = (
      window as unknown as {
        ph: { reactorClient: { find(s: object): Promise<Found> } };
      }
    ).ph.reactorClient;
    const found = await client.find({ type: "issueyard/issue" });
    return found.results.find((d) => d.state.global.title === title)?.header.id;
  }, TITLE);
  expect(id).toBeTruthy();
  const owner = await desktop.renown.identity("owner");
  const call = graphql(desktop.stack.switchboardUrl, () => owner.bearerToken());
  let stored: { global?: { title?: string } } | undefined;
  await expect
    .poll(
      async () => {
        const data = await call<{
          document: { document: { state: typeof stored } };
        }>(
          "r",
          `query ($id: String!) { document(identifier: $id) { document { state } } }`,
          { id },
        ).catch(() => undefined);
        stored = data?.document.document.state;
        return stored?.global?.title;
      },
      { timeout: 30_000 },
    )
    .toBe(TITLE);

  await testInfo.attach("switchboard-issue.json", {
    body: JSON.stringify({ issueKey, id, state: stored }, null, 2),
    contentType: "application/json",
  });
});
