// deploy/.env.example is "the hosted column of the environment table" of 15
// (15-1: the image starts with exactly that column set). The table is the
// source: every variable it gives a hosted value must be in the example, and
// the example may add only the values compose.yaml and Caddy need.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const spec = readFileSync(
  path.join(root, "docs/specs/15-deployment-and-operations.md"),
  "utf8",
);
const example = readFileSync(path.join(root, "deploy/.env.example"), "utf8");

/** compose.yaml builds these from POSTGRES_PASSWORD and PUBLIC_URL, so the example doesn't carry them. */
const DERIVED = new Set([
  "TICKET_LANDIA_HOME_URL",
  "PH_REACTOR_DATABASE_URL",
  "DATABASE_URL",
]);
/** Values compose.yaml, Caddy, the backup and the monitor read, outside the table. */
const DEPLOYMENT_ONLY = new Set([
  "POSTGRES_PASSWORD",
  "HOME_DOMAIN",
  "APP_DOMAIN",
  "S3_DOMAIN",
  "CADDY_GLOBAL_OPTION",
  "NODE_EXTRA_CA_CERTS",
  "CADDY_ROOT_CERT",
  "TICKET_LANDIA_CSP_CONNECT_SRC",
  "BACKUP_INTERVAL_SECONDS",
  "BACKUP_KEEP_DAYS",
  "ALERT_WEBHOOK_URL",
  "ALERT_INTERVAL_SECONDS",
  "ALERT_REPEAT_SECONDS",
  "DATABASE_BYTES_LIMIT",
  "RENOWN_URL",
]);

type Kind = "set" | "optional" | "unset";

/** What each variable's hosted cell asks: a value, "Unset, or ...", or "Unset" and nothing else. */
function hostedColumn(): Map<string, Kind> {
  const section = spec.slice(
    spec.indexOf("### Environment per shape"),
    spec.indexOf("## Backup and restore"),
  );
  const kinds = new Map<string, Kind>();
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 5 || !cells[1].startsWith("`")) continue;
    const hosted = cells[3];
    const lead = hosted.replace(
      /^(Never set|Unset|None)(.*)$/s,
      (_all, word: string, rest: string) =>
        `${word}${/^(,| by default)/.test(rest) ? "+" : "-"}`,
    );
    const kind: Kind = lead.endsWith("+")
      ? "optional"
      : /^(Never set|Unset|None)-$/.test(lead)
        ? "unset"
        : "set";
    for (const match of cells[1].matchAll(/`([A-Z][A-Z0-9_]*)`/g)) {
      if (!DERIVED.has(match[1])) kinds.set(match[1], kind);
    }
  }
  return kinds;
}

const declared = new Set(
  [...example.matchAll(/^#?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]),
);
const active = new Set(
  [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]),
);

describe("deploy/.env.example", () => {
  const column = hostedColumn();
  const named = (kind: Kind) =>
    [...column].filter(([, k]) => k === kind).map(([name]) => name);

  it("names every variable the hosted column of the environment table sets", () => {
    expect(named("set").length).toBeGreaterThan(20);
    expect(named("set").filter((name) => !declared.has(name))).toEqual([]);
  });

  it("sets no variable that the hosted column says to leave unset", () => {
    expect(named("unset").filter((name) => active.has(name))).toEqual([]);
  });

  it("carries nothing else, beyond what compose and Caddy need", () => {
    expect(
      [...declared].filter(
        (name) => !column.has(name) && !DEPLOYMENT_ONLY.has(name),
      ),
    ).toEqual([]);
  });
});
