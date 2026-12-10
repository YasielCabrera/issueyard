# Q14: does Connect's Inter keep `cv05`, `cv08` and `zero`?

Spec: [12 §2.3](../../specs/12-design-system.md#23-fonts), [13](../../specs/13-open-questions.md#already-checked-on-630-dev17).

## Setup

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q14), where they still live.

`compare.mjs` renders `Il1 0O` at 64 px in two fonts, in Chromium:

- **connect**: Connect's Inter, the `@fontsource-variable/inter` file `inter-latin-opsz-normal.woff2` that `@powerhousedao/connect/fonts.css` names `"Inter"`.
- **upstream**: `inter-ui` 4.1.1, `variable/InterVariable.woff2`.

Each font is drawn with `font-feature-settings: normal`, then with each of `cv05`, `cv08` and `zero` on, and with all three. A feature works when turning it on changes the pixels.

```bash
node spikes/q14/compare.mjs   # PW_CHROMIUM_PATH=<chromium> to use another build
```

## Result

Powerhouse 6.3.0-dev.17 (`@fontsource-variable/inter` 5.3.0), Chromium 156 headless shell, 2026-12-01.

| Font                   | `cv05`             | `cv08`             | `zero`             |
| ---------------------- | ------------------ | ------------------ | ------------------ |
| Connect's Inter        | no change          | no change          | no change          |
| Upstream InterVariable | changes the glyphs | changes the glyphs | changes the glyphs |

`connect-all.png` (all three features on) is identical to `connect-off.png`: a plain `l`, a `1` with a flag and an open `0`. `upstream-all.png` shows the open `l` with a tail, the flat-topped `1` and the slashed zero.

## Decision

Failed. The fallback of 13 applies, as [12 §2.3](../../specs/12-design-system.md#23-fonts) already describes: `ui/style.css` imports `inter-ui/inter-variable.css` and sets `--font-sans: "InterVariable", "Inter", sans-serif`, and `html` sets the three features. The end-to-end test of criterion 6 (`tests/e2e/theme.e2e.ts`) renders the string in the built page and compares it with `tests/e2e/references/font-il1-0o.png`.
