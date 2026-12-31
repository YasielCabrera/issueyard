import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
const PARITY = ["board", "issue-panel", "settings-general"].flatMap((name) =>
  (["light", "dark"] as const).map((theme) => `${name}-${theme}.png`),
);

describe("reference screenshots", () => {
  // AC 16-7
  it.each(["shell-light.png", "shell-dark.png"])(
    "%s is committed with the product owner's approval and its date",
    (file) => {
      expect(existsSync(`${DIR}/${file}`)).toBe(true);
      expect(row(file)[4]).toMatch(APPROVED);
    },
  );

  // The e2e comparison proves parity only once the product owner has approved
  // the reference it compares against (16 "Reference screenshots").
  // AC 12-1
  it.each(PARITY)(
    "%s is committed with the product owner's approval and its date",
    (file) => {
      expect(existsSync(`${DIR}/${file}`)).toBe(true);
      expect(row(file)[4]).toMatch(APPROVED);
    },
  );
});
