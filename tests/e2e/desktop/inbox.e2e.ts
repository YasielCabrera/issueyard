// The inbox of 11 on the desktop stack: the notifier runs on the real
// Switchboard, so what the owner does in Connect reaches the second member's
// inbox through the index subgraph, and the owner's own inbox page loads
// through the same fields. The second member reads their inbox over GraphQL
// with their own token: a second signed-in browser context needs the
// invitation flow of M8.
import type { Page } from "@playwright/test";
import { generateId } from "document-model";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import { Issue } from "../../../document-models/issue/index.js";
import { t } from "../../../ui/strings/index.js";
import { addSecondMember } from "../../harness/second-member/index.js";
import { expect, openDesktopPage, test as desktopTest } from "./fixture.js";
import {
  executeInConnect,
  graphql,
  ownerReactor,
  seedWorld,
  type World,
} from "./world.js";

type Inbox = {
  rows: { type: string; issueKey: string | null; payload: unknown }[];
};

const test = desktopTest.extend<
  { page: Page },
  { world: World & { page: Page } }
>({
  world: [
    async ({ desktop, browser }, provide) => {
      const page = await openDesktopPage(browser, desktop);
      const world = await seedWorld(page, desktop, {
        name: "Acme",
        slug: "acme",
        projects: [
          {
            key: "IY",
            name: "Issueyard",
            issues: [{ title: "Fix login redirect", status: "Todo" }],
          },
        ],
      });
      await provide({ ...world, page });
      await page.context().close();
    },
    { scope: "worker", timeout: 600_000 },
  ],
  page: async ({ world }, provide) => {
    await provide(world.page);
  },
});

// AC 12-18
test("the second member hears of an assignment and a mention, and ?item= opens the owner's inbox", async ({
  page,
  world,
  desktop,
}) => {
  const owner = await desktop.renown.identity("owner");
  const bob = await desktop.renown.identity("intruder");
  const asBob = graphql(desktop.stack.switchboardUrl, () => bob.bearerToken());
  const reactor = await ownerReactor(desktop);
  const { rosters } = await reactor.read<{ rosters: RosterIds }>(
    world.workspaceId,
  );
  await addSecondMember({
    switchboardUrl: desktop.stack.switchboardUrl,
    admin: owner,
    workspaceId: world.workspaceId,
    rosters,
    member: bob,
  });

  const read = async () =>
    (
      await asBob<{ inbox: Inbox }>(
        "issueyard",
        `query ($w: PHID!) { inbox(workspaceId: $w, first: 20) { rows { type issueKey payload } } }`,
        { w: world.workspaceId },
      )
    ).inbox.rows;
  // Roster sync admits the member to the drive after the roster write.
  await expect
    .poll(
      () =>
        read().then(
          () => true,
          () => false,
        ),
      { timeout: 60_000 },
    )
    .toBe(true);

  const issueId = world.issues["Fix login redirect"].id;
  const at = new Date().toISOString();
  const actions = [
    Issue.actions.addAssignee({
      address: bob.address.toLowerCase(),
      at,
    }),
    Issue.actions.addComment({
      id: generateId(),
      body: `Over to you [@Bob](mention:${bob.address.toLowerCase()})`,
      internal: false,
      at,
    }),
  ];
  await executeInConnect(page, issueId, actions);

  await expect
    .poll(async () => (await read()).map((r) => r.type).sort(), {
      timeout: 90_000,
    })
    .toEqual(["ASSIGNED", "MENTIONED"]);
  expect((await read())[0].issueKey).toBe(
    world.issues["Fix login redirect"].key,
  );

  await page.goto("/acme/inbox");
  await expect(
    page.getByRole("heading", { name: new RegExp(t("inbox.title")) }),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(t("inbox.empty"))).toBeVisible();
  await page.goto("/acme/inbox?item=not-an-item");
  await expect(page.getByText(t("inbox.select.empty"))).toBeVisible({
    timeout: 30_000,
  });
});
