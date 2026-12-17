// AC 12-4: one Tailwind build per page. No stylesheet imports a compiled
// build, and the built page has one utilities layer.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { read, root } from "./css.js";

const COMPILED = [
  /@powerhousedao\/connect\/style\.css/,
  /dist\/style\.css/,
  /design-system\/style\.css/,
];

describe("stylesheet imports", () => {
  it.each(["style.css", "ui/style.css"])(
    "%s imports no compiled stylesheet",
    (file) => {
      const imports = read(file).match(/@import[^;]+;/g) ?? [];
      for (const line of imports) {
        for (const compiled of COMPILED) expect(line).not.toMatch(compiled);
      }
    },
  );
});

const dist = ".ph/connect-build/dist";
const built = existsSync(join(root, dist, "index.html"));

// Needs `pnpm exec ph-cli run connect build` first; CI runs it before this.
describe.runIf(built || process.env.CI)("the built page", () => {
  const html = built ? read(`${dist}/index.html`) : "";
  const linked = [...html.matchAll(/<link[^>]+href="\/([^"]+\.css)"/g)].map(
    (m) => m[1],
  );
  const sheets = [...new Set(linked)].map((path) => read(`${dist}/${path}`));
  const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(
    (m) => m[1],
  );
  const count = (css: string) =>
    css.match(/@layer utilities\s*\{/g)?.length ?? 0;

  it("loads one Tailwind build, with one utilities layer", () => {
    expect(built, `${dist} is missing: run ph-cli run connect build`).toBe(
      true,
    );
    expect(sheets.map(count).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("inlines the loading screen's CSS in the build's layer order", () => {
    const order = (css: string) => [
      ...new Set(css.match(/(?<=@layer )[\w-]+/g)),
    ];
    const page = sheets.find((css) => count(css) === 1)!;
    expect(inline.map(count).reduce((a, b) => a + b, 0)).toBe(1);
    // The sign-in splash in index.html is inline too, and has no layers.
    for (const css of inline.filter((css) => css.includes("@layer ")))
      expect(order(css)).toEqual(order(page));
  });
});
