# Reference screenshots

The `e2e` tests compare the app against these files (16 "Reference screenshots"). A reference changes only with a new approval by the product owner, recorded below with its date.

| File              | What                                                         | Captured                                            | Approved                                                            |
| ----------------- | ------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------- |
| `shell-light.png` | The empty shell at `/powerhouse`, 1440×900, light theme (M0) | 2026-12-01, Chromium 159, standalone `connect` host | Not yet                                                             |
| `shell-dark.png`  | The same in the dark theme (M0)                              | 2026-12-01, Chromium 159, standalone `connect` host | Not yet                                                             |
| `font-il1-0o.png` | `Il1 0O` at 64 px in the page's font, criterion 6 of 12 §8   | 2026-12-01, Chromium 159                            | Not needed: the upstream Inter glyphs, checked against `spikes/q14` |

To capture a missing reference, build Connect and run `pnpm exec playwright test -c tests/e2e --update-snapshots=missing`. Don't overwrite an approved one without a new approval.
