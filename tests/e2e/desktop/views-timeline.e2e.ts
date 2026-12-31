// The timeline and calendar layouts of 06 on the real reactor: one bar drag
// and one calendar drop, each a single SET_DATES that survives a reload.
import { Issue } from "../../../document-models/issue/index.js";
import { formatRange, t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, test } from "./views-world.js";
import { ownerReactor } from "./world.js";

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
  "drags a timeline bar by three days and drops a calendar issue on another day",
  { tag: "@slow" },
  async ({ page, world, desktop }) => {
    test.setTimeout(240_000);
    const bar = world.issues["Fix label sync"];
    const dated = world.issues["Polish the board cards"];
    const { execute, read } = await ownerReactor(desktop);
    /** The dates the Switchboard holds, which are what a reload reads back. */
    const datesOnSwitchboard = async (id: string) => {
      const { startDate, dueDate } = await read<{
        startDate: string | null;
        dueDate: string | null;
      }>(id);
      return `${startDate}..${dueDate}`;
    };
    const at = () => new Date().toISOString();
    await execute(bar.id, [
      Issue.actions.setDates({
        startDate: local(-1),
        dueDate: local(2),
        at: at(),
      }),
    ]);
    await execute(dated.id, [
      Issue.actions.setDates({
        startDate: null,
        dueDate: inMonth(10),
        at: at(),
      }),
    ]);

    // AC 06-23
    await openWorkspace(page, world, "/IY");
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
      .poll(() => datesOnSwitchboard(bar.id), { timeout: 60_000 })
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
    const issue = page.getByTestId(`calendar-issue-${dated.id}`);
    await expect(issue).toBeVisible({ timeout: 30_000 });
    await issue.dragTo(page.getByTestId(`calendar-day-${inMonth(12)}`));
    await expect(
      page
        .getByTestId(`calendar-day-${inMonth(12)}`)
        .getByTestId(`calendar-issue-${dated.id}`),
    ).toBeVisible();
    await expect
      .poll(() => datesOnSwitchboard(dated.id), { timeout: 60_000 })
      .toBe(`null..${inMonth(12)}`);
    await expect(async () => {
      await page.reload();
      await page.getByTestId("calendar").waitFor({ timeout: 20_000 });
      await expect(
        page
          .getByTestId(`calendar-day-${inMonth(12)}`)
          .getByTestId(`calendar-issue-${dated.id}`),
      ).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 90_000 });
  },
);
