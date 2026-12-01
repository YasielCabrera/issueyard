import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CI_CONFIG = ".github/workflows/ci.yml";

const SETTING = /^\s*MILESTONE:\s*["']?([^"'\s#]*)["']?\s*(?:#.*)?$/;

function parseMilestone(value: string, source: string): number {
  if (!/^\d$/.test(value)) {
    throw new Error(
      `${source}: MILESTONE is "${value}"; it must be a number from 0 to 9`,
    );
  }
  return Number(value);
}

/** `MILESTONE` from the environment when set, otherwise from the CI configuration. */
export function readMilestone(
  root: string,
  override: string | undefined,
): number {
  if (override !== undefined && override !== "") {
    return parseMilestone(
      override.trim(),
      "the MILESTONE environment variable",
    );
  }
  const path = join(root, CI_CONFIG);
  if (!existsSync(path)) {
    throw new Error(
      `${CI_CONFIG} doesn't exist, and MILESTONE isn't set in the environment`,
    );
  }
  const values = new Set(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => SETTING.exec(line)?.[1])
      .filter((value) => value !== undefined),
  );
  if (values.size !== 1) {
    throw new Error(
      `${CI_CONFIG} must set MILESTONE to one value, and it sets ${values.size === 0 ? "none" : [...values].join(", ")}`,
    );
  }
  return parseMilestone([...values][0], CI_CONFIG);
}
