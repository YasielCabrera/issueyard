// The inbox of 11 on the desktop stack: the notifier runs on the real
// Switchboard, so what the owner does in Connect reaches the second member's
// inbox through the index subgraph, and the owner's own inbox page loads
// through the same fields. The second member reads their inbox over GraphQL
// with their own token: a second signed-in browser context needs the
// invitation flow of M8.
import type { Page } from "@playwright/test";
import { generateId } from "document-model";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import { t } from "../../../ui/strings/index.js";
import { addSecondMember } from "../../harness/second-member/index.js";
import { expect, test as desktopTest } from "./fixture.js";
import { seedWorld, type World } from "./world.js";

type Inbox = {
  rows: { type: string; ticketKey: string | null; payload: unknown }[];
};

const test = desktopTest.extend<
  { page: Page },
  { world: World & { page: Page } }
>({
  world: [
    async ({ desktop, browser }, provide) => {
      const context = await browser.newContext({
        baseURL: desktop.stack.connectUrl,
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const world = await seedWorld(page, desktop, {
        name: "Acme",
        slug: "acme",
        projects: [
          {
            key: "TL",
            name: "Ticket Landia",
            tickets: [{ title: "Fix login redirect", status: "Todo" }],
          },
        ],
      });
      await provide({ ...world, page });
      await context.close();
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
  const call = async <T>(
    path: string,
    token: string,
    query: string,
    variables = {},
  ) => {
    const response = await fetch(
      `${desktop.stack.switchboardUrl}/graphql/${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
      },
    );
    const body = (await response.json()) as {
      data?: T;
      errors?: { message: string }[];
    };
    if (!body.data) throw new Error(JSON.stringify(body.errors));
    return body.data;
  };
  const state = await call<{
    document: { document: { state: { global: { rosters: RosterIds } } } };
  }>(
    "r",
    await owner.bearerToken(),
    `query ($id: String!) { document(identifier: $id) { document { state } } }`,
    { id: world.workspaceId },
  );
  await addSecondMember({
    switchboardUrl: desktop.stack.switchboardUrl,
    admin: owner,
    workspaceId: world.workspaceId,
    rosters: state.document.document.state.global.rosters,
    member: bob,
  });

  const read = async () =>
    (
      await call<{ inbox: Inbox }>(
        "ticket-landia",
        await bob.bearerToken(),
        `query ($w: PHID!) { inbox(workspaceId: $w, first: 20) { rows { type ticketKey payload } } }`,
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

  const ticketId = world.tickets["Fix login redirect"].id;
  const at = new Date().toISOString();
  const actions = [
    Ticket.actions.addAssignee({
      address: bob.address.toLowerCase(),
      at,
    }),
    Ticket.actions.addComment({
      id: generateId(),
      body: `Over to you [@Bob](mention:${bob.address.toLowerCase()})`,
      internal: false,
      at,
    }),
  ];
  await page.evaluate(
    async ({ id, actions }) => {
      const client = (
        window as unknown as {
          ph: {
            reactorClient: {
              write: {
                execute(
                  id: string,
                  b: string,
                  a: object[],
                ): Promise<{ readable: Promise<unknown> }>;
              };
            };
          };
        }
      ).ph.reactorClient;
      await (
        await client.write.execute(id, "main", actions)
      ).readable;
    },
    { id: ticketId, actions },
  );

  await expect
    .poll(async () => (await read()).map((r) => r.type).sort(), {
      timeout: 90_000,
    })
    .toEqual(["ASSIGNED", "MENTIONED"]);
  expect((await read())[0].ticketKey).toBe(
    world.tickets["Fix login redirect"].key,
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
