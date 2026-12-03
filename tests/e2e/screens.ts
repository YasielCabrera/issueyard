// Screenshots of each screen and state for a person to look through, under
// .ph/screens/<run>/. playwright.config.ts names the run's folder once in
// the runner, and every worker inherits it, so one run's captures sit
// together and a later run never overwrites them.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const root = fileURLToPath(new URL("../../", import.meta.url));

export const SCREENS = path.join(
  root,
  process.env.TICKET_LANDIA_SCREENS ?? ".ph/screens/unnamed-run",
);

/** Saves the page as `<name>.png` in this run's screens folder. */
export async function screen(page: Page, name: string) {
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENS, `${name}.png`),
    animations: "disabled",
  });
}
