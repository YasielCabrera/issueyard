// Q14: does Connect's Inter keep cv05, cv08 and zero?
//
// Renders "Il1 0O" in Connect's Inter (the @fontsource-variable/inter opsz
// file that @powerhousedao/connect/fonts.css names "Inter") and in the
// upstream build (inter-ui, "InterVariable"), each with every feature off,
// then with one feature on at a time. A feature works in a build when turning
// it on changes the pixels. Prints one row per build and feature, and writes
// the PNGs next to this script for a person to look at.
//
//   PW_CHROMIUM_PATH=<chromium> node spikes/q14/compare.mjs
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const require = createRequire(
  realpathSync(join(root, "node_modules/@powerhousedao/connect/package.json")),
);

const fonts = {
  connect:
    require.resolve("@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2"),
  upstream: join(root, "node_modules/inter-ui/variable/InterVariable.woff2"),
};
const settings = {
  off: "normal",
  cv05: '"cv05" 1',
  cv08: '"cv08" 1',
  zero: '"zero" 1',
  all: '"cv05" 1, "cv08" 1, "zero" 1',
};

const dataUrl = (file) =>
  `data:font/woff2;base64,${readFileSync(file).toString("base64")}`;
const html = `<!doctype html><style>
${Object.entries(fonts)
  .map(
    ([name, file]) =>
      `@font-face { font-family: "${name}"; src: url(${dataUrl(file)}) format("woff2"); }`,
  )
  .join("\n")}
body { margin: 0; background: #fff; color: #000; }
p { margin: 0; padding: 8px; font-size: 64px; line-height: 1; width: max-content; }
</style><body>${Object.keys(fonts)
  .flatMap((font) =>
    Object.entries(settings).map(
      ([feature, value]) =>
        `<p id="${font}-${feature}" style="font-family:'${font}';font-feature-settings:${value.replaceAll('"', "'")}">Il1 0O</p>`,
    ),
  )
  .join("")}</body>`;

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_PATH,
});
const page = await browser.newPage();
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);

const hashes = {};
for (const font of Object.keys(fonts)) {
  for (const feature of Object.keys(settings)) {
    const png = await page.locator(`#${font}-${feature}`).screenshot();
    writeFileSync(join(here, `${font}-${feature}.png`), png);
    hashes[`${font}-${feature}`] = createHash("sha256")
      .update(png)
      .digest("hex");
  }
}
await browser.close();

const rows = [];
for (const font of Object.keys(fonts)) {
  for (const feature of ["cv05", "cv08", "zero"]) {
    rows.push({
      font,
      feature,
      changesGlyphs: hashes[`${font}-${feature}`] !== hashes[`${font}-off`],
    });
  }
}
console.table(rows);
const connectKeepsAll = rows
  .filter((r) => r.font === "connect")
  .every((r) => r.changesGlyphs);
console.log(
  `Connect's Inter keeps all three features: ${connectKeepsAll ? "yes" : "no"}`,
);
process.exitCode = connectKeepsAll ? 0 : 1;
