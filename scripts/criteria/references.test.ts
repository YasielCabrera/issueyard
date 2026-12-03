import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readMilestone } from "./milestone.ts";

const DIR = "tests/e2e/references";
const APPROVED = /^\d{4}-\d{2}-\d{2}, by the product owner$/;

/** The cells of the README's row for `file`. */
function row(file: string): string[] {
  const line = readFileSync(`${DIR}/README.md`, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`| \`${file}\``));
  expect(line, `no row for ${file}`).toBeDefined();
  return line!.split("|").map((cell) => cell.trim());
}

/** The pairs of 12 §8 criterion 1, each in light and dark. */
const PARITY = ["board", "ticket-panel", "settings-general"].flatMap((name) =>
  (["light", "dark"] as const).map((theme) => `${name}-${theme}.png`),
);

// The parity screenshots run in tests/e2e/desktop/ against these files, but
// a comparison only proves parity once the product owner has approved what
// it compares against (16 "Reference screenshots"). The criterion's
// milestone is M2, so from MILESTONE 2 this fails until every pair is
// approved, and the e2e tests' claim of AC 12-1 can't turn it green alone.
const parityEnforced = readMilestone(process.cwd(), process.env.MILESTONE) >= 2;

describe("reference screenshots", () => {
  // AC 16-7
  it.each(["shell-light.png", "shell-dark.png"])(
    "%s is committed with the product owner's approval and its date",
    (file) => {
      expect(existsSync(`${DIR}/${file}`)).toBe(true);
      expect(row(file)[4]).toMatch(APPROVED);
    },
  );

  it.each(PARITY)("%s is committed and has a README row", (file) => {
    expect(existsSync(`${DIR}/${file}`)).toBe(true);
    expect(row(file)[4]).toBeTruthy();
  });

  // AC 12-1
  it.runIf(parityEnforced).each(PARITY)(
    "%s carries the product owner's approval and its date",
    (file) => {
      expect(row(file)[4]).toMatch(APPROVED);
    },
  );
});
