// The timeline and calendar layouts of 06 on the real reactor: one bar drag
// and one calendar drop, each a single SET_DATES that survives a reload.
import type { Action } from "document-model";
import { Ticket } from "../../../document-models/ticket/index.js";
import { formatRange, t } from "../../../ui/strings/index.js";
import type { Desktop } from "./fixture.js";
import { expect, openWorkspace, test } from "./views-world.js";

async function reactor(desktop: Desktop, body: object) {
  const owner = await desktop.renown.identity("owner");
  const response = await fetch(`${desktop.stack.switchboardUrl}/graphql/r`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await owner.bearerToken()}`,
    },
    body: JSON.stringify(body),
  });
  return (await response.json()) as {
    data?: Record<string, unknown>;
    errors?: unknown[];
  };
}

/** The dates the Switchboard holds, which are what a reload reads back. */
async function datesOnSwitchboard(desktop: Desktop, id: string) {
  const body = await reactor(desktop, {
    query: `query ($id: String!) { document(identifier: $id) { document { state } } }`,
    variables: { id },
  });
  const state = (
    body.data as {
      document: {
        document: {
          state: {
            global: { startDate: string | null; dueDate: string | null };
          };
        };
      };
    }
  ).document.document.state.global;
  return `${state.startDate}..${state.dueDate}`;
}

async function execute(desktop: Desktop, id: string, actions: Action[]) {
  const body = await reactor(desktop, {
    query: `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
    variables: {
      id,
      actions: actions.map((a) => ({
        id: a.id,
        type: a.type,
        timestampUtcMs: a.timestampUtcMs,
        input: a.input,
        scope: a.scope,
      })),
    },
  });
  if (body.errors?.length) throw new Error(JSON.stringify(body.errors));
}

const pad = (n: number) => String(n).padStart(2, "0");
const local = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const inMonth = (day: number) => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(day)}`;
};

test(
  "drags a timeline bar by three days and drops a calendar ticket on another day",
  { tag: "@slow" },
  async ({ page, world, desktop }) => {
    test.setTimeout(240_000);
    const bar = world.tickets["Fix label sync"];
    const dated = world.tickets["Polish the board cards"];
    const at = () => new Date().toISOString();
    await execute(desktop, bar.id, [
      Ticket.actions.setDates({
        startDate: local(-1),
        dueDate: local(2),
        at: at(),
      }),
    ]);
    await execute(desktop, dated.id, [
      Ticket.actions.setDates({
        startDate: null,
        dueDate: inMonth(10),
        at: at(),
      }),
    ]);

    // AC 06-23
    await openWorkspace(page, world, "/TL");
    // The world is shared, so an earlier file may have left the table open.
    await page
      .getByRole("radiogroup", { name: t("views.toolbar.layout") })
      .waitFor();
    await page.keyboard.press("3");
    const item = page.getByTestId(`timeline-item-${bar.id}`);
    await expect(item).toBeVisible({ timeout: 60_000 });
    const box = (await item.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 96, box.y + box.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    const moved = formatRange(local(2), local(5));
    await expect(
      page.getByRole("button", {
        name: t("views.timeline.bar", {
          key: bar.key,
          title: "Fix label sync",
          range: moved,
        }),
      }),
    ).toBeVisible();

    await expect
      .poll(() => datesOnSwitchboard(desktop, bar.id), { timeout: 60_000 })
      .toBe(`${local(2)}..${local(5)}`);
    await expect(async () => {
      await page.reload();
      await page.getByTestId("timeline").waitFor({ timeout: 20_000 });
      await expect(
        page.getByRole("button", {
          name: t("views.timeline.bar", {
            key: bar.key,
            title: "Fix label sync",
            range: moved,
          }),
        }),
      ).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 90_000 });

    // AC 06-24
    await page.keyboard.press("4");
    const ticket = page.getByTestId(`calendar-ticket-${dated.id}`);
    await expect(ticket).toBeVisible({ timeout: 30_000 });
    await ticket.dragTo(page.getByTestId(`calendar-day-${inMonth(12)}`));
    await expect(
      page
        .getByTestId(`calendar-day-${inMonth(12)}`)
        .getByTestId(`calendar-ticket-${dated.id}`),
    ).toBeVisible();
    await expect
      .poll(() => datesOnSwitchboard(desktop, dated.id), { timeout: 60_000 })
      .toBe(`null..${inMonth(12)}`);
    await expect(async () => {
      await page.reload();
      await page.getByTestId("calendar").waitFor({ timeout: 20_000 });
      await expect(
        page
          .getByTestId(`calendar-day-${inMonth(12)}`)
          .getByTestId(`calendar-ticket-${dated.id}`),
      ).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 90_000 });
  },
);
