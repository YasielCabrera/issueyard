import { describe, expect, it } from "vitest";
// AC 12-2: every token of 12 §3.1, §3.2 and §3.4 has its light value on
// :root and, where its dark value differs, that value on :root.dark; no ui/
// file uses a Tailwind palette color class.
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import {
  codeSpans,
  declarationsOf,
  normalize,
  read,
  root,
  specTable,
} from "./css.js";

type Expected = {
  token: string;
  light: string;
  dark: string | undefined;
  file: string;
};

const SAME = /^(same|same formula|—)$/;

/** The dark value a cell gives: undefined when it is the light one. */
function darkOf(cell: string, light: string): string | undefined {
  if (SAME.test(cell)) {
    return undefined;
  }
  const percent = /^same with (\d+%)$/.exec(cell);
  if (percent) {
    return light.replace(/\d+%/, percent[1]);
  }
  const value = normalize(codeSpans(cell)[0] ?? cell);
  return value === light ? undefined : value;
}

function themeTokens(): Expected[] {
  return specTable("### 3.1 Theme tokens (`ui/style.css`)").flatMap(
    ([token, light, dark]) => {
      const names = codeSpans(token);
      // `--chart-1` … `--chart-5`: one light value per token.
      if (names.length === 2 && token.includes("…")) {
        const [first, last] = names.map((name) =>
          Number(/\d+$/.exec(name)![0]),
        );
        const values = codeSpans(light).map(normalize);
        return values
          .map((value, i) => ({
            token: names[0].replace(/\d+$/, String(first + i)),
            light: value,
            dark: darkOf(dark, value),
            file: "ui/style.css",
          }))
          .slice(0, last - first + 1);
      }
      const value = normalize(codeSpans(light)[0]);
      return [
        {
          token: names[0],
          light: value,
          dark: darkOf(dark, value),
          file: "ui/style.css",
        },
      ];
    },
  );
}

const packageRows = specTable(
  "### 3.2 Package tokens (`style.css`, namespaced)",
);
const shadowRows = specTable("### 3.4 Shadows");

function packageTokens(): Expected[] {
  return [
    ...packageRows.map(
      ([token, , light, dark]) => [token, light, dark] as const,
    ),
    ...shadowRows.map(([token, light, dark]) => [token, light, dark] as const),
  ].map(([token, lightCell, darkCell]) => {
    const light = normalize(codeSpans(lightCell)[0]);
    return {
      token: codeSpans(token)[0],
      light,
      dark: darkOf(darkCell, light),
      file: "style.css",
    };
  });
}

const expected = [...themeTokens(), ...packageTokens()];

describe("token coverage (12 §3)", () => {
  it("reads every row of the three tables", () => {
    expect(expected.filter((t) => t.file === "ui/style.css")).toHaveLength(34);
    expect(packageRows).toHaveLength(20);
    expect(shadowRows).toHaveLength(6);
  });

  it.each(expected)(
    "$token has the spec's light and dark values",
    ({ token, light, dark, file }) => {
      const css = read(file);
      const onRoot = declarationsOf(css, ":root");
      const onDark = declarationsOf(css, ":root.dark");
      expect(onRoot.get(token), `${token} on :root in ${file}`).toBe(light);
      if (dark === undefined) {
        if (onDark.has(token)) {
          expect(onDark.get(token), `${token} on :root.dark`).toBe(light);
        }
      } else {
        expect(onDark.get(token), `${token} on :root.dark in ${file}`).toBe(
          dark,
        );
      }
    },
  );

  it("maps each package token to its Tailwind color", () => {
    const inline = declarationsOf(read("style.css"), "@theme inline");
    for (const [token, color] of packageRows) {
      const name = codeSpans(token)[0];
      expect(inline.get(`--color-${codeSpans(color)[0]}`), name).toBe(
        `var(${name})`,
      );
    }
  });

  it("gives each shadow its elevation utility", () => {
    const css = read("style.css").replaceAll(/\s+/g, " ");
    for (const [cell] of shadowRows) {
      const [token, utility] = codeSpans(cell);
      expect(css).toContain(
        `@utility ${utility} { box-shadow: var(${token}); }`,
      );
    }
  });
});

const PALETTE =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|caret|accent|decoration|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;

function sourcesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourcesIn(path);
    }
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : [];
  });
}

describe("semantic colors only (12 §2.1)", () => {
  it.each(sourcesIn(join(root, "ui")).map((file) => relative(root, file)))(
    "%s uses no Tailwind palette color class",
    (file) => {
      expect(read(file)).not.toMatch(PALETTE);
    },
  );
});
