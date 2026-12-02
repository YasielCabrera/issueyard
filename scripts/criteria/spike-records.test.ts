// AC 16-6
// Every spike that gates M1 or the M0 shell, and Q26 and Q27, is recorded: a
// folder under spikes/ with a script and a README that states a result, and an
// entry in 13 "Already checked" that links to it. Parts that honestly haven't
// run are listed in spikes/open-parts.md, and each README must still name them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sections, tables, type Section } from "./markdown.ts";
import { parseSpec, readSpec } from "./specs.ts";

const ROOT = join(import.meta.dirname, "../..");

function spec(number: string) {
  const found = readSpec(ROOT, number);
  if (!found) {
    throw new Error(`docs/specs has no spec ${number}`);
  }
  return found;
}

function section(text: string, title: RegExp): Section {
  const found = sections(text).find((s) => title.test(s.title));
  if (!found) {
    throw new Error(`no section matching ${title}`);
  }
  return found;
}

const spikeIds = (text: string) =>
  [...text.matchAll(/\bQ(\d+)\b/g)].map((match) => Number(match[1]));

/** The ids in the first column of the two tables AC 16-6 names, plus the ids its text names. */
function requiredSpikes(): number[] {
  const testing = spec("16");
  const ids = [
    /^First: the spikes that gate M1/,
    /^Second: the spikes that gate the M0 shell/,
  ].flatMap((title) =>
    tables(section(testing.text, title).body).flatMap((table) =>
      table.rows.flatMap((row) => spikeIds(row.cells[0] ?? "")),
    ),
  );
  const criterion = parseSpec(testing.file, testing.text).criteria.find(
    (c) => c.id === "AC 16-6",
  );
  if (!criterion) {
    throw new Error("16 has no AC 16-6");
  }
  const named = criterion.text.split("first two tables")[1] ?? "";
  return [...new Set([...ids, ...spikeIds(named.split(".")[0] ?? "")])];
}

const folderOf = (id: number) => `spikes/q${String(id).padStart(2, "0")}`;

const readme = (id: number) => {
  const path = join(ROOT, folderOf(id), "README.md");
  return existsSync(path) ? readFileSync(path, "utf8") : null;
};

const RESULT =
  /^(#{2,3} Results?\b|\*\*Result\b|\*\*[^*\n]*\b(pass|passed|passes|fail|failed|fails|partial)\b)/im;
const SAYS_OPEN = /\b(still open|stays open|the run is open|open until)\b/i;

type OpenPart = { spike: number; part: string; names: string; closes: string };

function openParts(): OpenPart[] {
  const text = readFileSync(join(ROOT, "spikes/open-parts.md"), "utf8");
  const table = tables(section(text, /^Spike parts still open/).body).at(0);
  if (!table) {
    throw new Error("spikes/open-parts.md has no table");
  }
  return table.rows.map(({ cells }) => ({
    spike: spikeIds(cells[0] ?? "")[0] ?? Number.NaN,
    part: cells[1] ?? "",
    names: cells[2] ?? "",
    closes: cells[3] ?? "",
  }));
}

const required = requiredSpikes();

describe("spike records (16 AC 16-6)", () => {
  it("reads the spikes from 16's tables", () => {
    // Q24 and Q6 close the first table, Q37 the second; Q26 and Q27 come from the criterion.
    expect(required).toEqual(
      expect.arrayContaining([1, 6, 17, 24, 26, 27, 37]),
    );
  });

  it.each(required.map((id) => [`Q${id}`, id] as const))(
    "%s has a folder with a script and a README that states a result",
    (_, id) => {
      const folder = join(ROOT, folderOf(id));
      expect(existsSync(folder), `${folderOf(id)}/ is missing`).toBe(true);
      expect(
        readdirSync(folder).some((name) => /\.(ts|mjs|js|sh)$/.test(name)),
        `${folderOf(id)}/ has no script`,
      ).toBe(true);
      const text = readme(id);
      expect(text, `${folderOf(id)}/README.md is missing`).not.toBeNull();
      expect(text, `${folderOf(id)}/README.md states no result`).toMatch(
        RESULT,
      );
    },
  );

  it.each(required.map((id) => [`Q${id}`, id] as const))(
    '%s has an entry in 13 "Already checked" that links to its folder',
    (_, id) => {
      const checked = section(spec("13").text, /^Already checked/);
      const entry = checked.body.find(
        (line) =>
          new RegExp(`\\bQ${id}\\b`).test(line.text) &&
          line.text.includes(`](../../${folderOf(id)}/`),
      );
      expect(
        entry,
        `13 "Already checked" has no entry for Q${id} linking ${folderOf(id)}/`,
      ).toBeDefined();
    },
  );

  const parts = openParts();

  it.each(parts.map((p) => [`Q${p.spike}`, p.part, p] as const))(
    "%s is still open: %s",
    (_, __, part) => {
      expect(required, `Q${part.spike} is not a spike of AC 16-6`).toContain(
        part.spike,
      );
      expect(part.closes, "the row says what closes it").not.toBe("");
      expect(
        readme(part.spike) ?? "",
        `${folderOf(part.spike)}/README.md no longer names "${part.names}": record the result and delete the row in spikes/open-parts.md`,
      ).toContain(part.names);
    },
  );

  it("lists every part a README says is still open", () => {
    const unlisted = required.filter(
      (id) =>
        SAYS_OPEN.test(readme(id) ?? "") &&
        !parts.some((part) => part.spike === id),
    );
    expect(
      unlisted.map((id) => `Q${id}`),
      "add these to spikes/open-parts.md",
    ).toEqual([]);
  });
});
