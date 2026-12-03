// The DOM half of visual parity (12 §8 criterion 1): the sizes and surfaces
// the criterion names, read from the page beside each reference capture, so
// a change that keeps the pixels within the threshold still can't drift
// from the design system's numbers.
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixture.js";

/** The computed color of `token` as a background, for comparing surfaces. */
function tokenColor(page: Page, token: string) {
  return page.evaluate((token) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = `var(${token})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, token);
}

function measure(locator: Locator) {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      background: style.backgroundColor,
      padding: style.padding,
      radius: style.borderRadius,
      border: style.borderTopWidth,
      shadow: style.boxShadow,
    };
  });
}

async function surface(page: Page, locator: Locator, token: string) {
  expect((await measure(locator)).background, token).toBe(
    await tokenColor(page, token),
  );
}

/** Header 48 px; sidebar 256 px on `--sidebar`. */
export async function expectShell(page: Page) {
  const header = page.locator("[data-slot=shell-content] > header");
  expect((await measure(header)).height).toBe(48);
  const sidebar = page.locator("[data-slot=sidebar-container]");
  expect((await measure(sidebar)).width).toBe(256);
  await surface(page, page.locator("[data-slot=sidebar-inner]"), "--sidebar");
}

/** Columns 348 px on `--tl-kanban-column`; cards 12 px padding, 8 px radius, no border. */
export async function expectBoard(page: Page) {
  await expectShell(page);
  const column = page.getByTestId("board-column").first();
  expect((await measure(column)).width).toBe(348);
  await surface(page, column, "--tl-kanban-column");
  for (const card of await page
    .getByTestId("ticket-card")
    .locator("article")
    .all()) {
    const box = await measure(card);
    expect(box.padding).toBe("12px");
    expect(box.radius).toBe("8px");
    expect(box.border).toBe("0px");
  }
}

/** The panel 720 px on `--card` with the side-panel shadow. */
export async function expectPanel(page: Page) {
  await expectShell(page);
  const panel = page.locator("[data-slot=ticket-panel]");
  const box = await measure(panel);
  expect(Math.round(box.width)).toBe(720);
  await surface(page, panel, "--card");
  const shadow = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.boxShadow = "var(--tl-shadow-side-panel)";
    document.body.append(probe);
    const value = getComputedStyle(probe).boxShadow;
    probe.remove();
    return value;
  });
  expect(box.shadow).toBe(shadow);
}

/** The settings measure 768 px, with the controls in an 11rem column. */
export async function expectSettings(page: Page) {
  await expectShell(page);
  const settings = page.locator("[data-slot=settings-page]");
  expect((await measure(settings)).width).toBe(768);
  const rem = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  for (const control of await page
    .locator("[data-slot=settings-control]")
    .all())
    expect((await measure(control)).width).toBe(11 * rem);
}
