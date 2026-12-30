# Design system

This spec says how Issueyard looks: the principles, the tokens, how they are wired into our Connect host, the app shell, the layout of each screen, and the URL map. Behavior (what a control does, what data a list shows) belongs to the feature specs: [05-issues.md](05-issues.md), [06-views-and-navigation.md](06-views-and-navigation.md), [07-plans.md](07-plans.md), [08-github-sync.md](08-github-sync.md), [09-planning.md](09-planning.md), [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

The target look is It's a Plan's default palette (decision D7). Values below are taken from It's a Plan `1.13.0` (`DESIGN.md`, `apps/web/src/app/globals.css` and component sizes). It's a Plan is AGPL-3.0: we record token values and describe layouts; we never copy its component code or CSS rules.

## 1. Principles

The register is a calm, dense, monochrome product UI, in the style of Linear, Vercel and Raycast. Hierarchy comes from type weight, spacing and small background shifts, not from boxes and lines.

| Principle | Rule |
|---|---|
| Borderless first | Separate surfaces by whitespace, then by a background shift, then by soft elevation. Add a hairline `border` only when those fail. No card inside a card, no box around every block, no colored strip on the left edge of a card. |
| Depth over lines | Raise a surface with a 3–5% lightness shift plus a soft shadow, not a 1px border. Grids that need lines (calendar, tables) use `border` hairlines. |
| One focal point | Each view has one main action. Only that action uses `primary`. Other actions are `ghost` or `outline`. The header never holds a `primary` button. |
| Measured contrast | APCA targets: body text Lc ≥ 75 (including `muted-foreground` on every surface and the label on `primary`); small state text (`destructive-text`, `warning`) Lc ≥ 60; large or bold text Lc ≥ 45; non-text UI (icons, focus ring, hairlines next to controls) Lc ≥ 30. |
| Restrained motion | Hover and color changes 120–200 ms; entrances 250–400 ms. Animate only `transform` and `opacity` (plus background color on hover). Honor `prefers-reduced-motion`. |
| One typeface | Inter for everything. Size and weight carry hierarchy; no display face. Chrome text is 12–14 px; long reading (plans) is 16 px. |
| Spacing | 8 px grid with 4 px as the half step. Space inside a group < between groups < between sections. |
| Radius | Base 10 px; the scale grows with element size; padding is never smaller than the radius. |
| Neutral surfaces | Grayscale with no hue. The page is never pure white or pure black. Color appears only for meaning: status, priority, labels, health, errors, selection. |

## 2. Implementation in Powerhouse

Issueyard runs as our own Connect host ([architecture](02-architecture.md#hosts)). The `connect` host selects `ui/routes/` with `runner.routes`; `ui/routes/_app.tsx` is the shell, importing only from `@powerhousedao/connect/layout` so the generic plugin's UI never loads, and our pages and Connect overrides live in `ui/routes/_app/`. The `generic` plugin is left out of the host, which drops its drive chrome and lets core modals take our `modalFrame`. `hosts/connect/routes/` stays empty, because `ph build` offers every non-override file in it to other Connects. Connect's root (`__root.tsx`) can't be overridden: it renders the page, the title and the loading shell. Connect has two sign-in gates. The drive route has one, which our `_app/d/$driveSlug` override replaces. Core's root has the other: when the Switchboard refuses the caller (401 or 403), the root shows core's "Sign in to continue" card in place of every route, ours included. The desktop Switchboard refuses anonymous callers from M0, but the card shows only when the app's own backend refuses the caller, and the desktop's backend is Connect's worker reactor, so a signed-out desktop shows our `/onboarding` (Q33). Our tokens style that root, its gate and core's modals too.

### 2.1 Files

There is one Tailwind v4 build per page. It is made from two files.

| File | Ships with the package | Holds |
|---|---|---|
| `style.css` (package root) | Yes, as `dist/style.css` in the `external-packages` layer | Connect's layer order; `@import "tailwindcss"`; `@import "@powerhousedao/connect/tailwind.css"`; `@import "tw-animate-css"` (shadcn's enter/exit classes; the design system has no animation plugin). Our own tokens, namespaced `--iy-*`, with light values on `:root` and dark values on `:root.dark`. An `@theme inline` block that maps each `--iy-*` color to a Tailwind color (`--color-kanban-card: var(--iy-kanban-card)`). `@utility elevation-*` classes for shadows. Editor content typography (`.iy-md`) in `@layer components`. |
| `ui/style.css` | No; this Connect only | The theme. The build reads a host's stylesheet from the folder that holds its routes folder, so with `runner.routes` at `ui/routes/` the file is `ui/style.css`, and the scaffold's `hosts/connect/style.css` is deleted ([02](02-architecture.md#scaffold-edits-m0-checklist)). `@import "inter-ui/inter-variable.css"`. `@theme static` with `--font-sans`, the `--radius-*` scale and the `--text-*--line-height` overrides. `:root` and `:root.dark` values for the shadcn token names the design system already uses, plus `--radius`. Global rules outside any `@layer`: `html` font features, scrollbars, floating-surface shadows, dialog shadows, alert borders. |
| `components.json` | No | shadcn config: style `new-york`, base color `neutral`, CSS variables on, icon library `lucide`, CSS file `style.css`, aliases into `ui/`. |
| `ui/components/` | Yes | shadcn components, kept as the CLI generates them except for the import rewrite the Powerhouse docs require (relative paths that end in `.js`; the project has no `@/` alias), which `node ui/components/shadcn-imports.mjs` applies after every `shadcn add`. The CLI writes into a literal `@/ui/` folder; the script moves the files into `ui/`, splits inline `type` imports, and imports Radix from the `@radix-ui/react-*` packages the design system uses instead of the CLI's `radix-ui`. Lint skips `ui/components/ui/` and `ui/hooks/`, the CLI's output. Theming happens through tokens and the global `[data-slot=…]` rules, so components can be re-added without merging. |
| `ui/shell/`, `ui/screens/` | Yes | Our shell parts (sidebar, header, side panel, banners, command palette) and screen components. Route files stay thin and render these. |

Why two files: package tokens are namespaced so that a stock Connect that loads our package is not re-themed; the shadcn names (`--background`, `--primary`, …) are Connect's own theme and are only set in our host file.

Rules:

- **Never import a compiled stylesheet** (`@powerhousedao/connect/style.css`, any package's `dist/style.css`). A second build re-emits the utilities in a different order. CI fails if `style.css` or `ui/style.css` imports either.
- **Set every semantic token twice**, on `:root` and on `:root.dark`. A `:root` value alone ties with the design system's `.dark` block, comes later, and wins in dark mode too. `:root.dark` (specificity 0,2,0) beats the design system's `.dark` (0,1,0).
- **Theme variables go in `@theme static`** in the host file. Without `static`, Tailwind drops a theme variable that only the package's classes use, and those classes fall back to the defaults.
- **Use semantic tokens only.** The design system redefines Tailwind's palette (`--color-gray-*`, `--color-red-*`), so classes like `bg-gray-100` do not mean what Tailwind's docs say. Components use `bg-background`, `text-muted-foreground`, `bg-kanban-card` and so on.
- **Shadows are custom properties plus `@utility` classes** (`elevation-overlay { box-shadow: var(--iy-shadow-overlay) }`). Tailwind inlines `--shadow-*` theme values at build time, so a dark override of a theme shadow would never apply.
- **shadcn tokens map without changes.** The design system's `theme.css` already maps `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--chart-1..5` and `--sidebar-*` to `--color-*`. Connect core's tokens (`@powerhousedao/connect-core/theme.css`, classes `bg-core-bg`, `text-core-fg` and so on) derive from the same names: `--ph-core-bg`, `--ph-core-fg`, `--ph-core-muted`, `--ph-core-border`, `--ph-core-hover` and `--ph-core-danger` read `--background`, `--foreground`, `--muted-foreground`, `--border`, `--accent` and `--destructive`, so the root, the 404, the auth gate and core modals follow our theme. `--ph-core-link`, `--ph-core-string` and `--ph-core-number` are core's own fixed colors (checked in M0). Only `--radius` is missing; the host file adds it.
- **Tokens we leave alone:** `--info`, `--success`, `--hover`, `--active`, `--disabled` and `--destructive-foreground` keep the design system's values. Our UI does not use them except `--destructive-foreground` (white label on a destructive button), which is correct as is.
- **Remove `ph-default-styles`.** The codegen editor template wraps content in it, which restyles headings and inputs. Delete the wrapper from `editors/issue`, `editors/plan` and `editors/workspace-app`.
- **Core modals** (`login`, `createDocument`, confirmations) get our dialog look through `staticData.modalFrame` on the `_app` route, rendered with core's `ModalDialog`. Our own dialogs use shadcn `Dialog`, not `ModalDialog`; do not open Radix popovers from inside a core modal, because a native modal dialog sits in the browser's top layer above them.

### 2.2 Components and icons

- shadcn components to add: `button`, `input`, `textarea`, `label`, `select`, `checkbox`, `switch`, `radio-group`, `toggle-group`, `tabs`, `dropdown-menu`, `context-menu`, `popover`, `tooltip`, `dialog`, `sheet`, `command`, `sidebar`, `avatar`, `badge`, `separator`, `skeleton`, `breadcrumb`, `kbd`, `progress`, `calendar`, `alert`, `sonner`. There is no charting library: the burn-up is hand-drawn inline SVG (§3.8).
- After `shadcn add`, review the diff to `style.css`: the CLI may append token blocks. Tokens belong in the host file; delete what it adds.
- Use the same Radix, `cmdk`, `class-variance-authority`, `tailwind-merge` and `lucide-react` versions as `@powerhousedao/design-system` where they overlap, so the page loads one copy.
- Icons are `lucide-react`, 16 px in chrome (`size-4`), 14 px in rows and pills (`size-3.5`), 10 px inside meta pills (`size-2.5`), stroke width default. Status and priority icons are our own small SVG components (below), not lucide. The GitHub mark is our own SVG, since lucide's brand icons are deprecated.
- **Person avatars** are the member's `avatarUrl` when set, else the blockies identicon of their address (`ui/components/identicon.tsx`): the 8×8 mirrored pattern wallets such as MetaMask draw, so an address looks the same here as in the wallet. A GitHub-only person is drawn from `gh:<login>`. Agents keep the square bot avatar.
- `@powerhousedao/design-system` is optional; use it only for `RevisionHistory` (plan and issue history).

### 2.3 Fonts

Connect self-hosts Inter through `@fontsource-variable/inter`, renamed "Inter". That build lacks the `cv05` and `cv08` character variants, which separate `l`, `I` and `1`, and the slashed zero (Q14, [docs/spikes/q14](../spikes/q14/README.md)). The host file therefore loads the upstream build (`inter-ui`, family `InterVariable`) and sets `--font-sans: "InterVariable", "Inter", sans-serif`. The `html` element gets `font-feature-settings: "cv05" 1, "cv08" 1, "zero" 1` (slashed zero).

### 2.4 Dark mode

- The `.dark` class on `<html>` switches themes. Connect's root calls `initTheme()`; we only read and write it.
- `useTheme()` returns `{ theme, isSystem, setTheme }`; `setTheme("light" | "dark" | "system")` changes Connect's theme. The account menu's theme row uses it. Persistence and cross-tab sync are checked in M0 (acceptance 5). The `?theme=` global query parameter still works.
- Pass the resolved theme to `sonner`'s `Toaster`. The charts read theme tokens, so they follow it without a prop.
- The theme is per device, through `useTheme()`; nothing about it is stored on the Switchboard.

## 3. Tokens

### 3.1 Theme tokens (`ui/style.css`)

| Token | Light (`:root`) | Dark (`:root.dark`) | Use |
|---|---|---|---|
| `--background` | `oklch(0.985 0 0)` | `oklch(0.185 0 0)` | Page |
| `--foreground` | `oklch(0.18 0 0)` | `oklch(0.965 0 0)` | Body text |
| `--card` | `oklch(0.998 0 0)` | `oklch(0.225 0 0)` | Issue side panel, raised surfaces |
| `--card-foreground` | `oklch(0.18 0 0)` | `oklch(0.965 0 0)` | |
| `--popover` | `oklch(0.998 0 0)` | `oklch(0.24 0 0)` | Menus, popovers, toasts, palette |
| `--popover-foreground` | `oklch(0.18 0 0)` | `oklch(0.965 0 0)` | |
| `--primary` | `oklch(0.22 0 0)` | `oklch(0.93 0 0)` | The one main action; unread dot |
| `--primary-foreground` | `oklch(0.985 0 0)` | `oklch(0.18 0 0)` | |
| `--secondary` | `oklch(0.96 0 0)` | `oklch(0.29 0 0)` | Selected chip, active tab, toggle on |
| `--secondary-foreground` | `oklch(0.22 0 0)` | `oklch(0.965 0 0)` | |
| `--muted` | `oklch(0.965 0 0)` | `oklch(0.29 0 0)` | Quiet fills: pills, kbd, banners, table header |
| `--muted-foreground` | `oklch(0.45 0 0)` | `oklch(0.865 0 0)` | Secondary text, identifiers, timestamps |
| `--accent` | `oklch(0.955 0 0)` | `oklch(0.3 0 0)` | Hover fill on rows and ghost buttons |
| `--accent-foreground` | `oklch(0.22 0 0)` | `oklch(0.965 0 0)` | |
| `--destructive` | `oklch(0.505 0.21 27)` | `oklch(0.77 0.18 22)` | Errors, delete, destructive button fill |
| `--warning` | `oklch(0.52 0.11 72)` | `oklch(0.82 0.14 80)` | Needs attention, nothing refused: offline, stale credential. Text and tint only |
| `--warning-foreground` | `oklch(0.985 0 0)` | `oklch(0.18 0 0)` | Ours: label if a core view puts text on `--warning` |
| `--border` | `oklch(0.905 0 0)` | `oklch(1 0 0 / 12%)` | Hairlines |
| `--input` | `oklch(0.88 0 0)` | `oklch(1 0 0 / 18%)` | Input borders |
| `--ring` | `oklch(0.62 0 0)` | `oklch(0.62 0 0)` | Focus ring |
| `--chart-1` … `--chart-5` | `oklch(0.87 0 0)`, `oklch(0.556 0 0)`, `oklch(0.439 0 0)`, `oklch(0.371 0 0)`, `oklch(0.269 0 0)` | same | Neutral chart ramp. Series of statuses or priorities use the entity's own color |
| `--sidebar` | `oklch(0.972 0 0)` | `oklch(0.145 0 0)` | Sidebar surface |
| `--sidebar-foreground` | `oklch(0.18 0 0)` | `oklch(0.965 0 0)` | |
| `--sidebar-primary` | `oklch(0.22 0 0)` | `oklch(0.93 0 0)` | |
| `--sidebar-primary-foreground` | `oklch(0.985 0 0)` | `oklch(0.18 0 0)` | |
| `--sidebar-accent` | `oklch(0.94 0 0)` | `oklch(0.24 0 0)` | Active and hovered nav item |
| `--sidebar-accent-foreground` | `oklch(0.22 0 0)` | `oklch(0.965 0 0)` | |
| `--sidebar-border` | `oklch(0.905 0 0)` | `oklch(1 0 0 / 12%)` | |
| `--sidebar-ring` | `oklch(0.62 0 0)` | `oklch(0.62 0 0)` | |
| `--radius` | `0.625rem` | — | Base radius |

### 3.2 Package tokens (`style.css`, namespaced)

| Token | Tailwind color | Light | Dark | Use |
|---|---|---|---|---|
| `--iy-destructive-text` | `destructive-text` | `var(--destructive)` | `oklch(0.82 0.13 20)` | Small red text: overdue date, error counts |
| `--iy-rail` | `rail` | `color-mix(in oklab, var(--background) 55%, var(--sidebar))` | same formula | Secondary column: plan comment rail, inbox list |
| `--iy-kanban-column` | `kanban-column` | `oklch(0.945 0 0)` | `oklch(0.16 0 0)` | Board column |
| `--iy-kanban-column-raised` | `kanban-column-raised` | `oklch(0.958 0 0)` | `oklch(0.19 0 0)` | Pinned column (Later, [06](06-views-and-navigation.md#later)) |
| `--iy-kanban-card` | `kanban-card` | `oklch(0.972 0 0)` | `oklch(0.215 0 0)` | Card |
| `--iy-kanban-card-hover` | `kanban-card-hover` | `oklch(0.995 0 0)` | `oklch(0.25 0 0)` | Card hover (background only, never the border) |
| `--iy-kanban-card-blocked` | `kanban-card-blocked` | `oklch(0.968 0.013 15)` | `oklch(0.215 0.03 10)` | Card of an issue blocked by an open issue (rose, same lightness) |
| `--iy-kanban-card-blocked-hover` | `kanban-card-blocked-hover` | `oklch(0.984 0.008 15)` | `oklch(0.25 0.034 10)` | |
| `--iy-kanban-card-selected` | `kanban-card-selected` | `oklch(0.925 0.04 265)` | `oklch(0.31 0.07 266)` | Multi-selected card or row (blue tint); overrides hover |
| `--iy-row-blocked` | `row-blocked` | `oklch(0.978 0.01 15)` | `oklch(0.2 0.024 10)` | Blocked table row |
| `--iy-row-blocked-hover` | `row-blocked-hover` | `oklch(0.963 0.014 15)` | `oklch(0.235 0.03 10)` | |
| `--iy-overdue` | `overdue` | `color-mix(in oklab, var(--destructive) 9%, var(--iy-kanban-card))` | same with 12% | Overdue date pill fill |
| `--iy-priority-urgent` | `priority-urgent` | `#f2683c` | `#f2683c` | |
| `--iy-priority-high` | `priority-high` | `#f97316` | `#f97316` | |
| `--iy-priority-medium` | `priority-medium` | `#eab308` | `#eab308` | |
| `--iy-priority-low` | `priority-low` | `#6b7280` | `#9ca3af` | |
| `--iy-priority-none` | `priority-none` | `var(--muted-foreground)` | same | Ours |
| `--iy-health-on-track` | `health-on-track` | `oklch(0.56 0.14 150)` | `oklch(0.76 0.16 150)` | Ours. Health dot and meter: on track |
| `--iy-health-at-risk` | `health-at-risk` | `var(--warning)` | same | Health dot and meter: at risk |
| `--iy-health-off-track` | `health-off-track` | `var(--destructive)` | same | Health dot and meter: off track |
| `--iy-agent-sheen` | `agent-sheen` | `oklch(0 0 0 / 10%)` | `oklch(1 0 0 / 20%)` | Light that crosses the agent "Working" chip |

### 3.3 Status, priority and label colors

Status colors are data on each `Status` ([domain model](03-domain-model.md#project-issueyardproject)), used as stored in both themes. The seeded defaults are defined in [03](03-domain-model.md#project-issueyardproject) and repeated here for the designer:

| Status | Category | Color |
|---|---|---|
| Backlog | BACKLOG | `#71717a` |
| Todo | UNSTARTED | `#6b7280` |
| In Progress | STARTED | `#eab308` |
| In Review | STARTED | `#8b5cf6` |
| Done | COMPLETED | `#22c55e` |
| Canceled | CANCELED | `#ef4444` |

- **Status icon** (14 px circle in the status color): dashed outline for BACKLOG, plain outline for UNSTARTED, half-filled for STARTED, filled with a check for COMPLETED, filled with a cross for CANCELED.
- **Priority icon** (14 px): three ascending bars, filled 1, 2 or 3 for low, medium and high in the priority color; urgent is a filled rounded square with `!` in `priority-urgent`; none is three bars in `priority-none` at 40% opacity.
- **Labels** render as a 6 px dot in the label color plus the name, on a `muted` pill. Label and status colors are never used as text color.
- **Health** ([09](09-planning.md#progress-and-health)) has three colors, `health-on-track`, `health-at-risk` and `health-off-track`. A health badge is an 8 px dot in the health color plus the words "On track", "At risk" or "Off track" in `foreground`, with no fill. "No health" is a `muted-foreground` ring and text. The colors are used for the dot, the fill of the initiative's timeline meter and the caption mark of a burn-up, never as text color.

### 3.4 Shadows

Defined on `:root` and `:root.dark` in `style.css`, used through `elevation-*` utilities.

| Token / utility | Light | Dark | Used by |
|---|---|---|---|
| `--iy-shadow-overlay` / `elevation-overlay` | `0 12px 28px -8px rgb(0 0 0 / .18), 0 4px 10px -4px rgb(0 0 0 / .1)` | `0 18px 40px -12px rgb(0 0 0 / .7), 0 6px 16px -6px rgb(0 0 0 / .55)` | Dropdown and context menus, select, popover, combobox, tooltip |
| `--iy-shadow-modal` / `elevation-modal` | `0 32px 64px -16px rgb(0 0 0 / .28), 0 12px 24px -12px rgb(0 0 0 / .16)` | `0 40px 80px -20px rgb(0 0 0 / .85), 0 16px 32px -16px rgb(0 0 0 / .7)` | Dialogs, sheets, command palette, core modal frame |
| `--iy-shadow-side-panel` / `elevation-side-panel` | `0 0 28px 6px rgb(0 0 0 / .16)` | `0 0 28px 8px rgb(0 0 0 / .65)` | Issue side panel, narrow sidebar sheet |
| `--iy-shadow-pinned-column` / `elevation-pinned-column` | `0 0 18px 2px rgb(0 0 0 / .16)` | `0 0 20px 4px rgb(0 0 0 / .6)` | Pinned board column (Later) |
| `--iy-shadow-tile` / `elevation-tile` | `0 1px 2px rgb(0 0 0 / .04), 0 6px 16px -10px rgb(0 0 0 / .14)` | `inset 0 1px 0 rgb(255 255 255 / .04), 0 8px 20px -12px rgb(0 0 0 / .6)` | A card on the page: onboarding choices, empty states |
| `--iy-shadow-tile-hover` / `elevation-tile-hover` | `0 2px 4px rgb(0 0 0 / .05), 0 16px 32px -14px rgb(0 0 0 / .22)` | `inset 0 1px 0 rgb(255 255 255 / .06), 0 18px 36px -14px rgb(0 0 0 / .75)` | Hover of the above |

Global rules in the host file, outside `@layer` so they beat utilities: elements with `data-slot` `dropdown-menu-content`, `dropdown-menu-sub-content`, `context-menu-content`, `context-menu-sub-content`, `select-content`, `popover-content` and `tooltip-content` get the overlay shadow and a border color of `color-mix(in oklab, var(--border) 55%, transparent)`; `dialog-content` and `sheet-content` get the modal shadow; `alert` gets `border-width: 0`; the Radix popper wrapper of a tooltip gets `pointer-events: none`.

### 3.5 Typography

Font sizes are Tailwind's; line heights replace Tailwind's defaults (set in `@theme static`).

| Step | Size | Line height | Tracking | Used for |
|---|---|---|---|---|
| `text-[11px]` | 11 px | 1.5 | — | Card footer, kbd |
| `text-xs` | 12 px | 1.5 | — | Identifiers, timestamps, meta pills, table secondary text, section labels |
| `text-sm` | 14 px | 1.5 | — | Default chrome: nav, menus, buttons, rows, card titles |
| `text-base` | 16 px | 1.6 | — | Plan body |
| `text-lg` | 18 px | 1.55 (`leading-snug` on titles) | — | Issue and plan titles, new-issue title |
| `text-xl` | 20 px | 1.4 | — | Cycle and initiative detail titles |
| `text-2xl` | 24 px | 1.25 | -0.01em | Settings and list page titles |
| `text-3xl` | 30 px | 1.15 | -0.02em | Dashboard numbers (`tabular-nums`) |
| `text-4xl` | 36 px | 1.1 | -0.025em | Onboarding heading only |

Weights: 400 body, 500 for buttons, active nav, column and section headings, 600 for titles. Identifiers (`IY-42`) are `text-xs text-muted-foreground tabular-nums`. Project key tiles use `font-mono` 10 px, weight 600, uppercase. Kbd: `font-mono text-[11px]` on `muted`, `rounded-sm`, `px-1.5 py-0.5`.

Editor content (`.iy-md`, Tiptap): `text-sm` with line height 1.857 (26 px), 1.667 inside table cells; 1em between blocks; 1.75em above and 0.4em below `h1`–`h3`; `h1` 1.25em, `h2` 1.125em, `h3` 1em, all weight 600 and line height 1.25; 0.25em between list items; tables with 1 px `border` cells and a `muted` header row; placeholder in `muted-foreground`; images at most 500×500 px in descriptions and 300×500 px in comments. On the plan page `.iy-md` is `text-base` with line height 1.75 (28 px).

### 3.6 Radius, buttons, sizes

| Radius | Value | Used for |
|---|---|---|
| `rounded-sm` | 6 px (`0.6 × --radius`) | Pills, kbd, menu items, calendar chips |
| `rounded-md` | 8 px (0.8×) | Buttons, inputs, cards, board columns, nav items |
| `rounded-lg` | 10 px (1×) | Dialogs, popovers, bulk action bar |
| `rounded-xl` | 14 px (1.4×) | Tiles |
| `rounded-2xl` / `3xl` / `4xl` | 18 / 22 / 26 px | Not used in v1; defined for completeness |
| `rounded-full` | — | Avatars, status dots, unread dot |

| Button size | Box | Padding | Notes |
|---|---|---|---|
| `default` | `h-9` (36 px) | `px-4` | `text-sm font-medium`, `rounded-md` |
| `sm` | `h-8` (32 px) | `px-3` | Most chrome buttons |
| `lg` | `h-10` (40 px) | `px-6` | Onboarding only |
| `icon` / `icon-sm` / `icon-xs` | `size-9` / `size-8` / `size-7` | — | Header uses `icon-sm`; panel header uses `icon-xs` |

Variants: `default` (primary), `destructive`, `outline`, `secondary`, `ghost`, `link`. Focus: `ring-[3px] ring-ring/50` on `:focus-visible`.

| Element | Size |
|---|---|
| Sidebar | 16rem expanded; 3rem icon rail; 18rem as a sheet below 768 px |
| Header | 48 px (`h-12`), `px-4`, hairline under it |
| View row (tabs, Filter, Display) | `py-1.5 px-3`, controls `h-8`, hairline under it |
| Issue side panel | 720 px, at most 92vw; `px-8 pb-5` |
| Full-page issue | Main column at most 48rem (`max-w-3xl`), `px-8 py-6` (`px-12` from 1280 px); properties sidebar 340 px (resizable 260–560) from 1280 px |
| Board | `p-4`, 12 px between columns; column 348 px wide, `p-2`, `rounded-md`; collapsed column 40 px; card `p-3`, `rounded-md`, 8 px between cards |
| Table | Row 40 px; title column `minmax(220px, 1fr)`; group header 32 px |
| Timeline | Label column 256 px (160–640); issue row 36 px, group 32 px, sub-group 28 px, add row 28 px; day width 32 / 12 / 5 px at week / month / quarter zoom |
| Calendar | 7 × 6 month grid; Unscheduled panel 256 px at the start edge |
| Inbox | List pane at most 384 px (`max-w-sm`) |
| Dashboard grid | 12 columns, 40 px row unit, 24 px column gap, 16 px row gap; 2 columns below 768 px |
| Dialogs | Default 440 px; new issue 640 px; large 860 px; command palette 512 px with a 48 px input row |
| Settings | Content at most 48rem, `px-8 py-10`; control column 11rem |
| Workspace switcher popover | 640 px: workspaces column 200 px, projects list the rest |

### 3.7 Layers and motion

| Layer | `z-index` | Elements |
|---|---|---|
| Content | auto | Pages |
| Sticky in-scroll | 10 | Table header, group headers, panel header, pinned column (Later) |
| Floating in page | 30 | Bulk action bar |
| Side panel | 40 | Issue side panel |
| Overlays | 50 | Dialogs, sheets (including the narrow sidebar), popovers, menus, tooltips, command palette. All are Radix portals; a later portal stacks above an earlier one. |
| Toasts | sonner's own | Above overlays |
| Core modals | browser top layer | Connect's `ModalDialog` |

| Motion | Duration | Easing |
|---|---|---|
| Hover, color, background | 120 ms (cards), 150 ms (other) | `ease` |
| Menus, popovers, tooltips | shadcn defaults (fade and zoom 95%) | — |
| Dialogs | 200 ms fade and zoom | `ease-out` |
| Side panel, sheets | 250 ms slide from the end edge plus fade | `ease-out` |
| Agent "Working" chip | 2.4 s loop: the sheen crosses in 1.7 s, then rests. Every chip on the page sweeps in step | `linear` |
| Reduced motion | All of the above become instant except opacity fades of 150 ms or less | — |

### 3.8 Chart series

Charts are monochrome: series differ by line weight, dash and fill strength, and each is named in the legend, so no series is told apart by hue. Each chart is one inline SVG, drawn from the `--chart-*` and theme tokens. Only series that stand for an entity take its color (bars of a `breakdown` by status or priority).

| Chart | Series | Mark | Color |
|---|---|---|---|
| Burn-up | Scope | 1.5 px line | `muted-foreground` |
| | Started | 1.5 px line over an area | `--chart-2`; area at 15% |
| | Completed | 2 px line over an area | `foreground`; area at 12% |
| | Projection | 1.5 px dashed line from today to the projected date | `foreground` at 60% |
| | Range (optimistic to pessimistic) | Band | `foreground` at 8% |
| | End date or target date | 1 px vertical line with a `text-xs` label | `border` at full strength; label `muted-foreground` |
| | Today | 1 px vertical line | `primary` |
| Pulse heatmap | Empty cell | 12 px square, `rounded-sm`, 2 px gap | `muted` |
| | Levels 1 to 4 | The same square. A cell's level is its quartile among the non-empty cells shown. | `foreground` at 15%, 35%, 60% and 90% |

The burn-up caption ("Projected Dec 18, 5 days after the cycle ends") is `text-xs muted-foreground` with a 6 px dot: `health-on-track` when the projection is on or before the end date, `health-off-track` when it is after. Axis labels are `text-xs muted-foreground tabular-nums`; grid lines are `border` at 50%. The burn-up's time axis runs from the first day to the later of the end date and the projected date, never the pessimistic one; the future part of a source other than a cycle is capped at twice the history after today, and the projection and the range are cut at the axis end ([11](11-notifications-and-dashboards.md#widget-catalog)).

## 4. App shell

All three hosts use this shell and the same workspace screens. Inside Connect the shell fits the selected drive’s content area. Keep Connect’s outer rail. In place of the workspace switcher, the header row shows the one organization and opens its Home. Both that row and the Connect drive icon show the organization’s image logo when set and the Issueyard mark otherwise. Desktop and standalone retain the switcher and its existing tile rules. Browser hosts expose offline file status from the cloud button. The installed editor also says when its server can’t be reached and how many changes have not synced. While online it mentions a change only after ten seconds, because most sync sooner.

```text
┌────────────────────┬────────────────────────────────────────────────────────────────────┐
│ [▣] Acme        ⌄  │ [◧] │ issueyard › Bugs     [⌕ Search or run a command…  ⌘K] [+] [◐] (A) │ 48px
│────────────────────│────────────────────────────────────────────────────────────────────│
│ Inbox            3 │ [!] You're offline. Lists show the last sync.              Retry   │ banner
│ My issues         │────────────────────────────────────────────────────────────────────│
│ All issues        │ All  Bugs  Mine  +                                 Filter  Display │ view row
│ Dashboards         │────────────────────────────────────────────────────────────────────│
│ Initiatives        │ ┌Backlog 4───┐ ┌Todo 2──────┐ ┌In Progress 3┐        ┌────────────┐
│                    │ │ card       │ │ card       │ │ card        │        │ IY-42 ⋯ ⤢ ✕│
│ Projects         + │ │ card       │ │            │ │ card        │        │ Title      │
│ ▾ [IY] issue-land │ │            │ │            │ │             │        │ Description│
│     Board          │ │            │ │            │ │             │        │ Properties │
│     ★ Bugs         │ │            │ │            │ │             │        │ Activity   │
│     Cycles         │ └────────────┘ └────────────┘ └─────────────┘        │  720px     │
│ ▸ [API] Gateway    │                                                       └────────────┘
│────────────────────│
│ Settings         ↻ │
│ (A) Alice      ⌄   │
└────────────────────┴───────────────────────────────────────────────────────────────────
```

### 4.1 Sidebar

shadcn `Sidebar` on `--sidebar`, 16rem, collapsible to a 3rem icon rail with `Mod+B` or the header trigger. The state persists per device through the component's `sidebar_state` cookie.

- **Header: workspace switcher.** A row with the workspace tile (its logo, else its icon or first letter on the workspace color, 24 px, `rounded-md`), the workspace name (`text-sm font-medium`) and a chevron. It opens a 640 px popover. Left column: the account's workspaces (tile, name, role; the tile shows the logo or icon of the open workspace and of each attached one, and the first letter of the others), then *Workspace* settings for the open workspace, which opens the workspace door (§5.9), then Create workspace and, from M8, Join with an invite link. The list comes from the account registry ([02](02-architecture.md#the-account-registry)). The registry holds no role, so the role is read from the rosters of each workspace this Connect has attached, and a workspace that isn't attached yet shows none. Right column: the projects of the highlighted workspace that the user can read, with a search field, a sort menu (key, name), and groups Starred, Recently opened, All, Hidden. With three or fewer projects that aren't hidden, Starred and Recently opened are left out, because they would only repeat All. The groups come from `account.preferences`: `starredProjects`, `recentProjects` (the last 10 projects opened, newest first) and `hiddenProjects` ([03](03-domain-model.md#account-preferences)). A project row shows a tile (28 px: the project's logo or icon, else its key in `font-mono` 10 px uppercase on `muted`), the name, the key in `text-xs muted-foreground`, and star and hide toggles on hover. No row shows when a project was last active: the index has no such column, and the switcher lists workspaces whose index this Connect may not reach. Owners and admins see every restricted project, because they are in every project roster; members see only the restricted projects whose roster includes them. At the bottom of the projects panel, an owner or admin of the highlighted workspace gets New project, the same row as Create workspace. It closes the switcher, opens the create-project dialog for that workspace, and then opens the new project. The row needs that workspace's role, which this Connect has for the open workspace and for one it has attached. A workspace that isn't attached shows none. Clicking a workspace closes the switcher and opens `/$workspace` at once. A workspace this Connect has not attached starts that attach in the background, and the content area shows the loading skeleton until the drive opens. A failed attach shows an error and Retry there.
- **Main group:** Inbox (unread count badge, `tabular-nums`), My issues, All issues, Dashboards, Initiatives. Initiatives shows when at least one visible project has `features.initiatives` on.
- **Projects group:** label "Projects". An owner or admin gets a New project action on the label (shadcn `SidebarGroupAction`, `icon-sm`, tooltip and `aria-label` "New project"). It opens the create-project dialog, and the new project opens when creation finishes. When the workspace has no open project, one muted line under the label reads "No projects yet", for every role. The rail shows neither the line nor the action. Under the label, one row per visible, non-archived, non-hidden project, in the order the user chose. Dragging a row moves the project, with its expanded children, to another place in the list (dnd-kit, with the board's 6 px activation distance, so a click still opens the project and a drag never does). While it moves, the row is dimmed, a copy of it follows the pointer, and a 2 px line in `--sidebar-ring` marks where it will land. The order is kept in `account.preferences` (`projectOrder`, [03](03-domain-model.md#account-preferences)), so it follows the account to every device. Rows don't drag in the rail or in the mobile sheet, where a drag would fight the scroll. Projects missing from the saved order, such as new ones or all of them before the first drag, follow the ordered ones, starred first, then by name. A row is a 20 px tile (the project's logo or icon, else its key) plus the name; a chevron expands it; a `⋯` button on hover opens Star, Hide, Project settings. Expanded children, indented: Board (the project root), the user's favorite views (one row each, with the view's icon), Dashboards, Cycles when `features.cycles` is on, and Initiatives (the workspace list filtered to the project) when `features.initiatives` is on. Which projects are expanded is per device (localStorage).
- **Footer**, top to bottom: the Settings row, with the desktop update button at its end, then the account row. The version lives in the update button's card and in Settings › About.
  - Account row: 24 px avatar, display name, chevron; opens the account menu: the name, then the sync status; while a workspace is open, Account settings, Notifications and Your agents, which open the account door (§5.9); copy of the address (`0x12ab…9f3c`), Renown profile (`openProfile`); the theme row; Sign out. When sync needs the person (offline, a new sign-in, or a GitHub sync failure for an owner or admin, who can fix the repositories), the avatar carries a 12 px `!` badge in the status color and the row's accessible name adds the status.
  - Sync status, in the account menu under the name: a 6 px dot and a `text-xs` line. "Synced" (dot `muted-foreground`), "Connecting…" (dot `muted-foreground`, pulsing), "Offline · changes saved on this device" (dot `warning`) while a remote of the browser reactor fails or retries, "Sign in again to sync" (dot `warning`, with a Sign in item) when the owner refuses the credential, and "GitHub sync failed in 2 repositories" (dot `destructive`) with a "Review repositories" item that opens the first failing project's Repositories settings. Errors come from `project.syncStatus` ([GitHub sync](08-github-sync.md)). "3 changes didn't apply" ([05](05-issues.md#changes-that-didnt-apply)) joins the list when sync reports those changes.
- **Rail mode (3rem):** icons only, with tooltips; project rows become their tiles, whose children open as a fly-out menu; the footer shows Settings, the update button while it has news, and the avatar with its badge. The Projects group's New project action and its "No projects yet" line are not shown, and its rows don't drag.
- **Settings mode:** on any settings route the nav is replaced by "← Back to <workspace or project>" and the settings sections (§5.9). On a workspace settings page they are the sections of the page's door, the workspace door or the account door, and the nav ends with a link to the other door. Header and footer stay. The footer's Settings row opens the workspace door and is active only there.

### 4.2 Header

48 px, `px-4`, hairline under it, left to right:

1. Sidebar trigger (`icon-sm` ghost), then a 16 px vertical separator.
2. Breadcrumb in `text-sm font-medium`, truncating from the start: `Project › View`, `Project › parent keys › IY-42`, `IY-42 › P1 Plan title`, `Project › Cycles › Cycle 12`, `Initiatives › Title`, `Settings › Members`.
3. At the end: the search button (`h-8`, outline, at most 20rem, `text-sm text-muted-foreground`, search icon, "Search or run a command…", kbd `⌘K` or `Ctrl K`); New issue (`icon-sm` outline `+`, tooltip "New issue · N"). The header has no avatar: the account menu, with its theme row, opens only from the sidebar footer's account row.

The command palette (cmdk in a shadcn `CommandDialog`) and global shortcuts are mounted in `_app.tsx`; their behavior is in [06-views-and-navigation.md](06-views-and-navigation.md).

Issueyard has no embed mode (D24). The shell doesn't read `useConnectChrome().embedded`, so Connect's `embed` parameter changes nothing.

**The shell by milestone.** Every sidebar item needs a workspace, and the first milestones have none or an empty one:

- **M0.** There is no workspace model yet. After sign-in, `/onboarding` shows a placeholder empty state ("No workspace yet", no button). The shell itself renders on a stub `/$workspace` route and on the not-found page: the switcher shows the product name, the nav items are disabled, and the account menu and its theme row work. `/` redirects to `/onboarding`.
- **M1.** `/$workspace` with no project shows the empty state "Create your first project" with its button. With a project it redirects to `/$workspace/$projectKey`, the plain issue list. My issues, the board and the last-project redirect arrive in M2.

### 4.3 Issue side panel and full page

- **Side panel** (`?issue=IY-42`): fixed to the end edge, full viewport height (over the header), 720 px, `bg-card`, `elevation-side-panel`, no border and no scrim. Sticky header with `bg-card/85` and `backdrop-blur-md`: breadcrumb (`Project › ancestors › IY-42`, `text-xs muted`), save note ("Saving…", "Saved"), actions bar, Expand (to the full page), Close. Content order: [05](05-issues.md#issue-detail-layout). Enters with the side-panel motion.
- **Full page** (`/$workspace/issue/$issueKey`): inside the shell; same content in a main column of at most 48rem. From 1280 px the properties move to a 340 px right sidebar (resizable 260–560 px, width per device); below that they show under the title as a row of pills, as in the panel.

### 4.4 Toasts and banners

- **Toasts:** `sonner`, bottom end, on `popover` with a `border` hairline and `elevation-overlay`, at most 3 visible. Used for copy confirmations, undo offers ("Issue archived · Undo"), and refused operations (`denied`: "Only admins can edit statuses"; see [identity](04-identity-and-access.md#enforcement)).
- **Banners:** one row between the header and the page, full content width, `h-9`, `px-4`, `bg-muted`, `text-xs`, an icon in the severity color, the message, and at most one action at the end (ghost `sm`). No border. One banner shows at a time, in this priority: Switchboard unreachable ("Lists need a connection; open issues still work offline"), the desktop Switchboard's own key expired ("Approve"), Renown credential about to expire ("Sign in again"; once it has expired, the login page replaces the app, §5.12), offline, changes that did not apply after sync ("3 changes didn't apply · Review"; see [architecture](02-architecture.md#concurrency)). The sign-in banner can be dismissed with an X until the sign-in expires. Dismissed, it becomes a line in the account menu under the sync status, "Sign-in expires today at 6:29 PM" (dot `warning`), with a Sign in again item ([identity](04-identity-and-access.md#sign-in)). The expired key of a desktop Switchboard ([15](15-deployment-and-operations.md#desktop-bootstrap), step 8) opens a dialog when the app finds it at its start or after a sign-in, and only its banner when it expires while the owner works. The dialog opens Renown, follows the approval and closes itself; **Later** leaves the banner. Only the install's owner sees either.
- **Inline banners** inside an issue (description conflict with Reload / Keep mine, GitHub sync conflict, "reverted because your access changed") use the same style inside the content column, with `rounded-md`.

### 4.5 Loading screen and empty states

The build prerenders the `_app.tsx` layout at `/` in Node and inlines it into `index.html`, so the layout must render without `window` and without drives: while `useDrives()` is undefined its sidebar shows skeleton rows and its header is empty. In that render the layout's content area shows the route's `pendingComponent`, which is the content-area skeleton only, not a second shell. Empty states are centered in the page: a spot illustration (§4.6), a `text-sm font-medium` line, one `text-xs` line, and at most one button (the screen's main action, `primary`). The same layout shows a screen's error, offline, permission and not-found states. The spot is 168 px (`lg`) for a screen's own state, 120 px (`md`) inside a card, panel or pane and for not found, and 80 px (`sm`) in a dashboard widget, a settings list and the command palette. A state that has no spot, such as an unfinished screen, keeps a 32 px lucide icon in `muted-foreground`.

### 4.6 Artwork

The art style is **Low-poly Courtyard**: a low-poly, hand-painted harbor courtyard in warm light, with a night version for the dark theme. Art marks the moments where a person arrives, waits, or has nothing left to do, and the dead ends where something didn't load. It never goes where work happens.

There are two kinds:

- **Wallpaper:** a 16:9 scene. It covers the first run and the invite page: full-bleed from 700 px, with the step's card centred over it; below 700 px it is a band across the top that fades into `background`. The card is translucent `background` with a backdrop blur. The 404 shows it as a faded vignette above its text, Account → About as a banner above the title, and the desktop loading page behind its status line.
- **Spot:** a 1:1 prop group in an empty, error, offline, permission or not-found state (§4.5). The meaning picks the spot:

| Spot | Shown for |
|---|---|
| start | Create your first project |
| done | Inbox zero |
| mail | An invitation, and the inbox's reading pane before an item is picked |
| cycles | No cycles yet, cycles turned off |
| initiatives | No initiatives yet |
| rest | My issues with nothing assigned, created or running |
| search | No match for filters or a search, too many groups, the command palette with no result |
| lost | Not found: an issue, plan, initiative, inbox item or attachment |
| empty | A dashboard widget or a settings list with no rows |
| offline | No connection, a Switchboard out of reach |
| locked | Denied, not allowed, no account, a client too old, an approval to give |
| error | Any other failure, and states that offer Retry or a restart |

No art on boards, tables, issue cards, the issue panel's content, pickers, the content-area skeleton, the 150 ms list skeleton (art there would flash) and the placeholder of an unfinished screen. A widget too short for its spot drops the spot, never the text.

**App icon:** the courtyard gate, a low-poly stone arch with the sea and a sailboat behind it, on terracotta. It is the desktop app's icon (`hosts/desktop/icon.png`, drawn on the macOS icon grid; the desktop build makes every platform's icons from it), Connect's `branding.icon` with its installed-app sizes, the favicon, and the pulsing loader at first paint (`branding.loader`). At 16 and 32 px the favicon uses a simplified cut with no boat. The macOS menu bar shows a one-colour template of the arch instead (`hosts/desktop/shell/icons/tray-template.png`). The first run and the invite page show it at 48 px over the product name (`ui/shell/brand.tsx`). The files live in `ui/assets/brand/`.

The images live in `ui/assets/art/` as WebP: `spot-<name>-<light|dark>.webp` at 336 px square (2× of `lg`), at most 15 KB each, and `wall-<light|dark>-<1280|2560>.webp`, at most 200 KB each. They are decorative: `alt=""`, `aria-hidden`, not draggable, and the text beside them carries the meaning. Spots load lazily; the first run's wallpaper loads first (`fetchpriority="high"`). A spot is transparent around its subject, and its cobble patch fades out in alpha, so it sits on any surface. `ui/shell/art.tsx` holds the image map, `<Spot>`, `<Scenery>` and the wallpaper page.

### 4.7 Long values

A path, a URL, a command, an id or a computer's full name is something to act on, not to read. No screen prints one whole beside its labels.

- Show a short name (`ui/lib/short-names.ts`): a computer by its name up to the first dot, or "This computer"; a folder by its own name, with its repository in front when it is a worktree; a URL by its domain. A command or an id has no short name, so a button says what it copies.
- The full value is in a tooltip on hover and focus (`ShortValue`). Copy copies the full value, and its button is always visible, not only on hover (`CopyButton`, `CopyIconButton`).
- Where someone may need to read the whole value, such as a command to paste, a "Show …" button opens it, wrapped.
- A link that opens shows its domain first, because it could lead anywhere.
- Values people compare by eye stay in view: pairing codes and key fingerprints.

### 4.8 Failures

A failure message says what failed and what to do next, in plain words. A raw error, such as an exception, a database query, a status code or a path, is never on screen, not even behind a button.

- One component, `Failure` (`ui/components/failure.tsx`), in four sizes: `page` fills a pane (the inbox), `block` sits in a settings row or a dialog, `card` in a narrow popover (the sidebar's update card), and `row` on one line in a list (a repository).
- "Copy error details" copies the raw error for a bug report, with the app's version, and the time and the subject when they are known.
- A reason that already reads as a sentence, such as "The folder doesn't exist.", is shown, and there is nothing to copy. `reasonOf` (`ui/lib/errors.ts`) decides: the catalog's sentence for a code, or the error's own text when it holds only words.
- When something can be done, its button is beside the message: Try again, Reconnect. When Issueyard tries again by itself, the message says so.
- In a toast (`failureToast`), an error with a reason shows it. Any other says "Try again.", stays until it is dismissed and has a Copy error button. Many issues that fail alike make one toast (`failureToasts`).
- A one-line summary says only that it failed, and where: an inbox row, a desktop notification. The reason is on the page it opens.
- Text that comes from GitHub's sync is mapped in `ui/lib/sync-failure.ts`.

## 5. Screens

### 5.1 Issue views (project board, My issues, All issues, saved views)

All issue views share the view row (tabs left: "All" plus saved views and `+`; Filter and Display buttons right) and a filter pill row under it when filters are set. Layout switching (board, table, timeline, calendar), grouping and card properties are in [06-views-and-navigation.md](06-views-and-navigation.md).

**Board.** Columns on `kanban-column`, `rounded-md`, `p-2`, scrolling horizontally on the page background.

- Column header (`mb-2 ps-1`): status icon, status name (`text-sm font-medium`), count (`text-xs muted tabular-nums`). On hover or focus: `+` (new issue in this status) and a `⋯` menu with Collapse, Hide and Select all ([06](06-views-and-navigation.md#board)). A collapsed column is 40 px with its name in vertical text. Later ([06](06-views-and-navigation.md#later)): a pinned column is sticky at the start, on `kanban-column-raised` with `elevation-pinned-column`.
- Card anatomy (`kanban-card`, `p-3`, `rounded-md`, no border, no shadow; hover changes the background in 120 ms):

```text
┌──────────────────────────────────────────┐
│ [gh] IY-40 › IY-42                [prio] │  source mark (GitHub-linked issues), key with ancestors, priority icon
│ Fix label sync when the repository is    │  title, text-sm leading-snug, 2-line clamp
│ archived                                 │
│ [3d] [Dec 4] [• bug] [P1 Ready] [PR #12] │  meta pills, min-height 22px, wrap
│ Updated 2h ago               (bot)(A)(B) │  text-[11px] muted at 70%; agent + assignee avatars, 20px, overlapping 6px
└──────────────────────────────────────────┘
```

- Meta pills: `h-5`, `px-1.5`, `rounded-sm`, `text-xs`, `bg-muted`, 10 px icon: time in status, start date, due date (`overdue` fill and `destructive-text` when past), labels, estimate, cycle, plan state, linked PR state. A provisional key (`IY-·k3f9`) is `muted-foreground` with the tooltip "Waiting for a number from the workspace server" ([05](05-issues.md#provisional-key)). A GitHub sync conflict adds a 14 px alert icon in `destructive-text` after the key.
- Blocked issues use `kanban-card-blocked`; selected ones `kanban-card-selected`. The drag preview adds a large soft shadow. The bulk action bar floats at the bottom center: `bg-popover`, `rounded-lg`, `elevation-overlay`, count plus actions.

**Table.** Sticky header row (`text-xs muted`, `bg-background`). Row 40 px with hover `accent`, selected `kanban-card-selected`, blocked `row-blocked`. Columns: selection checkbox (on hover or when selecting), status icon, key (`text-xs muted tabular-nums`) and title, then the view's `properties` ([06](06-views-and-navigation.md#display-schema); by default priority, labels, assignees, due date, updated). Group headers (32 px, sticky): status icon, name, count. A quick-add row ends each group.

**Timeline.** Label column on `background` with key and title per row; track with day hairlines at 50% `border`, weekends on `muted` at 40%, today as a 1 px `primary` line. Bars are `rounded-sm`, 24 px tall inside the 36 px row, filled with the status color mixed 25% into the page, title inside when the bar is at least 64 px wide.

**Calendar.** Month grid with hairline cells and a weekday header row (`text-xs muted`). Each cell: date number at the top (`text-xs`; today on a `primary` circle), issue chips (`rounded-sm`, status dot, key, truncated title, `text-xs`, hover `accent`), then "+3 more". Unscheduled issues list in a 256 px panel at the start.

### 5.2 New-issue dialog

640 px dialog (`elevation-modal`, `rounded-lg`, `p-6`). Header: "New issue", a project pill (picker), and an origin crumb when relevant ("Sub-issue of IY-12"). Title input (`text-lg font-semibold`, no border). Description editor (`.iy-md`). Pill row (`mt-4`, wrap, `gap-2`): Status, Priority, Assignees, Labels, Cycle, Initiative, Estimate, Start, Due, Parent; unset pills are `ghost` with a muted label. Footer with a hairline above (`mt-4 pt-3`): Attach (ghost) at the start, "Create issue" (`primary`) at the end. An Expand control makes it full screen. Dropping a file anywhere shows a full-dialog drop overlay. Fields and defaults: [05-issues.md](05-issues.md).

With no open project the dialog replaces that form with an empty state (§4.5): "Create your first project", "Every issue belongs to a project.", and, for an owner or admin, Create project. That button opens the create-project dialog over this one. Once the project exists, the draft returns with that project and its default status, and a title already saved in the draft stays. Any other role sees "Ask a workspace admin to create a project." and no button.

### 5.3 Issue detail (panel, full page, inbox)

One content component in three containers. The order of the body and the property groups is in [05](05-issues.md#issue-detail-layout); this section gives only the look of each part.

- **Header:** panel header (§4.3) in the panel, breadcrumb in the page.
- **Notices:** inline banners (§4.4).
- **Title:** `text-lg font-semibold leading-snug`, auto-growing.
- **GitHub line** (linked issues): mark, `owner/repo#123`, GitHub issue state pill, sync state in `text-xs muted`.
- **Description:** `.iy-md`.
- **Add bar:** ghost `sm` buttons.
- **Properties:** full page from 1280 px: rows of a `text-xs muted` label (96 px) and a ghost value control. Panel and narrow page: one wrapping row of pills.
- **Sections:** each a `text-sm font-medium` heading with a count and a `+`, no box. Plan rows show `P1`, title, Draft or Ready pill, open comment count and updated by; sub-issues show a progress bar; link rows end with a state pill.
- **GitHub section** (linked issues): the GitHub issue line again with Refresh and Open on GitHub, then the GitHub tab ([08](08-github-sync.md#issue-detail)).
- **Status history:** a section like the others; bar segments and lanes in the status colors ([11](11-notifications-and-dashboards.md#status-history-on-an-issue)).
- **Activity and comments:** compact activity lines (`text-xs muted`, actor and change); comments with 24 px avatar, author, time, body (`.iy-md`), reactions, one level of replies indented 32 px. Agents get a square avatar with a bot icon and "Claude Code (for Alice)"; GitHub-synced comments show the GitHub mark; internal comments show an "Internal" pill with a lock icon. The composer sits at the end with an Internal toggle.

Actions bar (panel header and page header): `icon-xs` ghost buttons, then a `⋯` menu. Which actions appear, and in what order: [05](05-issues.md#issue-detail-layout), [08](08-github-sync.md).

### 5.4 Plan page

Full page inside the shell, two columns. Header row: breadcrumb `IY-42 › P1`, review pill (Draft on `secondary`; Ready with a check icon), revision `r7` (`text-xs muted`), updated by, and the actions listed in [07](07-plans.md#plan-page). Main column (at most 48rem): title (`text-lg font-semibold`) and body (`.iy-md` at `text-base`). Comment panel: 360 px by default on `rail`, no border; resizable to a minimum of 260 px, width per device; below 1024 px it stacks under the document. Its tabs (Open, Resolved, History), thread order and states are in [07](07-plans.md#plan-page). Look: tab counts in `text-xs muted`; thread cards without a box, 16 px apart; the quote or source excerpt in `text-xs muted-foreground` above the author line (`text-xs`); body `.iy-md`; the Outdated label as a `muted` pill. Highlighted anchors use `secondary` behind the quoted text. Behavior: [07-plans.md](07-plans.md).

### 5.5 Cycles

- **List** (`/$workspace/$projectKey/cycles`): page title, layout tabs Table and Timeline, "New cycle" (`primary`). Table: groups Active, Upcoming, Completed, each a `text-xs muted` heading over table rows (40 px): Name, Dates, Length, Issues, Progress (thin bar on `muted` plus percent).
- **List, Timeline layout:** the same groups as rows on a day track, built like the issue timeline (§5.1).
  - Label column 256 px on `background`: cycle name (`text-sm`, truncated). Rows are 40 px, group headings 32 px.
  - Track: 12 px per day, month labels in a sticky header (`text-xs muted`), day hairlines at 50% `border`, weekends on `muted` at 40%, today as a 1 px `primary` line. The track opens centered on today and scrolls horizontally.
  - Bar: `rounded-sm`, 28 px tall, on `muted`, with the progress share filled from the start edge in `foreground` at 20%. Inside, when the bar is at least 96 px wide: the name (`text-sm font-medium`), then the range and `18 / 29` in `text-xs muted-foreground tabular-nums`. A narrower bar shows them in a tooltip.
  - States: the active bar has a 1 px `ring` outline; completed bars are at 60% opacity and don't drag; an upcoming bar shows a grab cursor and 6 px resize zones at both edges, an active bar at its end edge only. A drop that would overlap animates back in 150 ms.
- **Detail:** header with name (`text-xl font-semibold`), state badge, date range and length, days left, goal (`text-sm muted`), progress (`text-sm`, "62% · 18 of 29 issues"), and an actions menu (Edit, Transfer N issues, Finish, Start next, Delete). Tabs: Issues (the view row and the cycle's issues on the board or table) and Progress (burn-up chart in the series of §3.8, scope numbers, by-assignee rows). The open tab is in the URL (`?tab=`). Behavior: [09-planning.md](09-planning.md#cycle-detail).

### 5.6 Initiatives

- **List:** status tabs with counts (All, Proposed, Planned, Active, Completed), "New initiative" (`primary`), table rows: Name, Priority, Owner, Target date, Projects (key tiles), Progress, Health badge (On track, At risk, Off track, or "No health" when health is null; dot plus text, no fill; colors in §3.3). Health is computed ([09-planning.md](09-planning.md)), not entered.
- **Detail:** header pills (status, priority, owner, start date, target date, health). A date pill shows its name in `muted-foreground` and then the date; an empty one has a 1 px `input` outline and no fill and reads "Not set" in `muted-foreground`; a passed target on an unfinished initiative has the `overdue` fill and `destructive-text`. Then tabs Overview (description and the update feed with a composer), Progress (charts), Issues (the work view across its projects). Behavior: [09-planning.md](09-planning.md).

### 5.7 Inbox

Split view. List pane (at most 384 px, on `rail`, no border): toolbar with unread count, type filter, show read and snoozed toggles, and a bulk `⋯` menu; rows with key and title (`text-sm`), the event line (`text-xs muted` with an icon: "Alice assigned you", "Claude Code marked P1 Ready"), elapsed time at the end, and an 8 px `primary` unread dot; read rows use `muted-foreground` for the title; hover swaps the time for actions (mark read, snooze, delete). Detail pane: the issue detail content (§5.3), or the plan view with the comment highlighted ([11](11-notifications-and-dashboards.md#inbox)). Below 768 px, or when the inbox itself is narrower than 672 px (the sidebar open between 768 and 1023 px), it shows the list or the detail, not both. The list pane is 320 px wide until the inbox reaches 1024 px. The detail pane insets the issue 16 px from its edges, and 32 px once the pane is 512 px wide. Behavior: [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

### 5.8 Dashboards

Edge to edge inside the shell (`px-6 py-4`, no centered measure). One toolbar row: on the left the dashboard tabs (pills, the active one on `accent` with its `…` menu, the others muted text) and "New dashboard", scrolling sideways with a fade when they overflow; on the right the freshness line (a 6 px `health-on-track` dot, or `health-off-track` offline, then `text-xs muted` words that hide below 860 px), a Refresh all icon button, and "Edit layout", which swaps to Add widget, Save (`primary`), Discard. Widgets sit on the 12-column grid and are borderless sections: a quiet header (title `text-sm font-medium`, then `text-xs muted` context, its own controls) with a hairline under it, then the body. A stat tile's header is its label in 13 px `muted` with no hairline; its number is 30 px semibold with tabular figures, and the whole tile is a button. Outside edit mode the widget menu shows on hover or focus, and always without hover. Charts are drawn in SVG or CSS; series differ by weight, dash or fill, never by hue, and only an entity's own color (a status) is colored. A dashboard with no widgets shows a centered empty state with Add widget. Full-width widgets (stat strip, pulse) break the two-column rhythm. In edit mode, a widget shows a resize handle and a drag cursor on its header; the placeholder is `muted` with a dashed `border`. Widget types and data: [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

### 5.9 Settings

Every settings page uses one layout:

- Content centered, at most 48rem wide, `px-8 py-10`.
- Page header: title (`text-2xl font-semibold tracking-tight`), one-line description (`text-sm muted`), and the autosave state at the end ("Saving…", "Saved", or an error with Retry). Controls never freeze while saving.
- Scope chip: above the title of every workspace and account settings page, a 22 px outline chip (`text-xs`, `muted-foreground`, with an icon) says whom the page's settings reach: "Everyone in *workspace*", "Only you, in *workspace*", "You, on every device" or "Only this computer". A group whose reach differs from its page's carries the chip after its heading. Project settings pages have none.
- Groups stacked with 40 px between them and a hairline rule; each group has a `text-sm font-medium` heading and an optional `text-xs muted` line. A group action sits beside the heading, and wraps under it when the heading would get narrower than 16rem. No box around a group, no card per row.
- Rows (`py-4`, 32 px gap): name (`text-sm`) and explanation (`text-xs muted`) at the start, the control in a fixed 11rem column at the end so controls line up. Below 640 px the control drops under the text. Free text that can outgrow the column goes under the name at full width at every size, left-aligned, and wraps at spaces before it breaks a word. So does the short name of a [long value](#47-long-values).
- List pages (members, statuses, labels, repositories, agents, projects) show rows with hover `accent` and row actions on hover; the header holds the page's one `primary` action.
- Dangerous actions (delete workspace, archive project) sit in a last group with a `destructive` outline button and a confirmation dialog.

Workspace settings come through two doors, so that what a page changes, and for whom, is clear before anything is touched:

- **The workspace door** opens from the sidebar's Settings row. It holds what the workspace's members share, then **You in *workspace***, what only the signed-in member sets in this workspace. Invites & roles is listed to owners and admins, and GitHub to members and above.
- **The account door** opens from the account menu. It holds what follows the account to every device, then **This computer**, what stays on this device.

Both doors live under `/$workspace/settings/<section>`, and the section decides the door. The nav shows one door's sections and ends with a link to the other door. The header breadcrumb reads `Settings › <section>` in the workspace door and `Account › <section>` in the account door.

| Door and group | Sections (sidebar order) | Contents |
|---|---|---|
| Workspace door: Workspace (scope "Everyone in *workspace*") | General | Name, slug, icon (text or an uploaded logo, [03](03-domain-model.md#tile-icons)) and color. **Member defaults**: the default project, and for owners and admins **Auto-watch for new members**, the workspace's auto-watch default ([11](11-notifications-and-dashboards.md#watchers-and-auto-watch)). Then **Move workspace to a cloud home** (owners, on the desktop that owns the workspace, when the account's home is a hosted Switchboard; a dialog names the cloud home and lists what must be connected again; M8, [04](04-identity-and-access.md#moving-a-workspace-to-a-cloud-home)); last, Delete workspace (owners, [04](04-identity-and-access.md#deleting-a-workspace)) |
| | Members | Member rows: avatar, name, `@handle`, GitHub login, role select, project access; no address. A member with no name and a handle that is the address stand-in shows the short address and a "No name yet" badge. Admins get a More menu per row with **Copy wallet address** and **Remove from workspace**. Add member by address or ENS. On a workspace that a desktop owns, the page says "Move this workspace to a cloud home to invite people" ([04](04-identity-and-access.md#invitations)). In trusted-team mode the page opens with a banner (below). |
| | Invites & roles | Invite links: role, projects, expiry, created by, revoke; Create invite, on a workspace with a hosted owner (M8); a short table of what each role can do |
| | Agents | The workspace's agents, for oversight: label, on behalf of, access level, last used, expiry, Revoke for the agent's member or an admin. Pairing lives under Account → Your agents ([10](10-agent-api.md#pairing)). After a workspace move each agent shows "Pair again". |
| | GitHub | Connections: account, kind, owner, Remove; Connect GitHub opens a dialog that shows the device-flow code and a Copy and open button. After a workspace move each connection shows "Reconnect". |
| | Projects | All projects the viewer can read, including archived and restricted ones: tile (logo or icon, else the key), name, restricted and archived pills. Owners and admins see every restricted project, because they are in every project roster; members see only those whose roster includes them. New project opens the create-project dialog: name, key, icon or logo and color, and a Restricted switch (from M8, and never in trusted-team mode). This dialog is the only place restriction is chosen; it can't change afterwards ([04](04-identity-and-access.md#project-restriction)). |
| Workspace door: You in *workspace* (scope "Only you, in *workspace*") | Your profile (`profile`) | The member's handle in this workspace (unique in it, [03](03-domain-model.md#workspace-issueyardworkspace)); **Auto-watch** for the signed-in member: Workspace default, Always, Never (`setAutoWatch`; disabled without a connection to the owner; [11](11-notifications-and-dashboards.md#watchers-and-auto-watch)); Leave workspace ([04](04-identity-and-access.md#leaving-a-workspace)) |
| Account door: Account (scope "You, on every device") | Preferences | Under "How you appear to the people you work with, and the preferences that follow your account to every device.": the account's name first, "Shown on issues, comments and mentions in all your workspaces." (saved on blur or Enter with `setAccountName` on the home, then `setMemberName` on the owner of every live membership without waiting; an invalid name is refused); the account-wide preferences (issue open mode and the other keys in [03](03-domain-model.md#account-preferences)), which live in the account document and follow the account everywhere; and under Advanced the wallet address, "Identifies your account.", short, with Copy, whose icon turns into a check for two seconds after a copy, and a toast says so when the copy fails. A last line says the theme is set on each computer and links to Appearance |
| | Notifications | **On this computer** (scope "Only this computer"): the desktop notifications switch. **What to show**: the per-type toggles (account-wide). A line says auto-watch is set per workspace and links to Your profile. Behavior: [11](11-notifications-and-dashboards.md#desktop-notifications) |
| | Your agents (`my-agents`) | The member's agents on this Switchboard, one row each: label, a sentence for what it may do and where, last used, and once the key has expired "Key expired" with Renew, which opens a dialog that follows the approval in Renown ([10](10-agent-api.md#expiry-and-revocation)). Nothing else on a closed row is interactive. A row opens in place to one line per workspace with access level, projects, may post to GitHub (comments, publishing and edits to the synced fields of tracked issues; P26, P38), last used and a menu with Remove from workspace; then the key's fingerprint and expiry, Add to workspace and Revoke agent. Remove and Revoke ask first. Revoked agents fold into one row at the end. Pair agent, the page's one primary button, opens a dialog that asks where the agent runs, then what it may do, then shows the command or the code to use ([10](10-agent-api.md#pairing)). The dialog names the server the agents pair with, by its domain, with Copy for the full address (§4.7). |
| | Devices & home (`devices`) | Three groups. **Home**: the account's home Switchboard on one row, its domain (§4.7) or "This device", with Copy for the full address, and **Change home** with a URL field that is never prefilled (M8, [04](04-identity-and-access.md#changing-home)). **Use a different home on this computer**, with the "Only this computer" chip. **Devices**: the account's registered devices, from the account document: label, Switchboard key, last seen; Sign out device. Under each device, one line per owner whose `devices` table doesn't match yet, read with `myDevices` on each owner ([18](18-index-api.md#schema)): "Sign-out hasn't reached *host* yet" (M8, [04](04-identity-and-access.md#devices)). |
| Account door: This computer (scope "Only this computer") | Appearance | Light, dark or system (§2.4), the same choice as the account menu's theme row |
| | Backup & restore (`backup`) | Listed in the desktop app to an owner of the open workspace; elsewhere the page says where backup is offered. The path of the data folder, the last backup (time, folder and size, or why it failed), the last restore (the backup it put back and the folder of the data from before, or why it failed), **Back up now**, which confirms that the app restarts, opens the folder dialog and restarts the stack, the backups the desktop knows, newest first (time, size, release and the name of the folder it is in, with Copy folder path and **Restore**, or why it can't be restored), and **Restore from a folder…** for a backup elsewhere, which opens the folder dialog; either restore shows the backup's time and size with what a restore replaces and keeps, warns when the backup's signing key isn't this desktop's, and restarts the stack ([15](15-deployment-and-operations.md#desktop-backup)) |
| | About | Version, the home's minimum client version, on the desktop **Check for updates**, which asks the release feed and offers what it finds with **Update and restart** and the download's progress ([15](15-deployment-and-operations.md#upgrades-and-version-skew)), Export diagnostics, and Open Inspector in the `dev` host. Behavior: [15](15-deployment-and-operations.md#monitoring), [17](17-engineering-conventions.md#telemetry) |
| Project | General | Name, key (editable until the first issue is numbered, then read-only), description, icon (text or an uploaded logo, [03](03-domain-model.md#tile-icons)) and color, lead; Access: whether the project is restricted, as text with no control (fixed at creation), and for a restricted project its roster, which always includes owners and admins; Archive project |
| | Statuses | Grouped by category; rows: drag handle, status icon in its color, name, default radio, close reason (canceled only), collapsed by default; Add status per category |
| | Labels | Groups with color; rows: color dot, name, description, issue count |
| | Repositories | Bound repositories: `owner/name`, sync mode, intake status, default publish target, last synced, why it doesn't sync (§4.8); Add repository |
| | Automation | Agent started, PR opened and PR merged target statuses: status pickers, each with an Off option (null = off; defaults In Progress, In Review, Done, [03](03-domain-model.md#project-issueyardproject)); auto-archive days; parent and sub-issue rules |
| | Features | Toggles: cycles, initiatives, estimates, sub-issues |

Behavior: [04-identity-and-access.md](04-identity-and-access.md), [05-issues.md](05-issues.md), [08-github-sync.md](08-github-sync.md), [09-planning.md](09-planning.md), [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

**Trusted-team mode.** When the owner reports `trustedTeamMode` (`serverInfo`, [18](18-index-api.md#schema); [04](04-identity-and-access.md#trusted-team-mode)), the app says that roles are advisory in the one place where roles are set:

- Workspace → Members opens with an inline banner (§4.4 style, `warning` icon, no action): "Roles are advisory on this server. Every member can change anything in this workspace; roles only decide what the app offers."
- The role select and the invite dialog offer Owner, Admin and Member. Guest isn't listed.
- The role table under Invites & roles carries the same sentence as its caption.
- The create-project dialog has no Restricted switch, and Project → General shows no Access group.

### 5.10 Onboarding and invite

Full pages without the shell over the courtyard wallpaper (§4.6), in a card at most 28rem wide: the app icon at 48 px over the product name (§4.6), then the step's content. Error and permission states show their spot at `md`. Tiles are `elevation-tile`, `rounded-xl`. The steps follow [04](04-identity-and-access.md#first-run).

| Step | Content | From |
|---|---|---|
| Where the account lives | Two tiles. **This device only**: "Your account and workspaces stay on this computer. You can connect a home later and move a workspace to it." **Connect to a home Switchboard**: a URL field that is always empty, since no build ships a home URL (P34), with the line "A home Switchboard is one you or your team run." The second tile appears from M8. A browser-only Connect has no Switchboard of its own, so it shows only the second tile. | M1 |
| Scan QR code | On a device with a touch screen and a camera, an `outline` `lg` button with the `ScanQrCode` icon above the URL field, here and in every form that asks for a server's address (the login page's **Use another account**, a drive's connection form). It opens a dialog with a square viewfinder (`rounded-lg`, `muted` until the camera starts). A code that isn't ours, or no camera, says so under it in `text-xs destructive-text`. The dialog closes at the first good code. The code itself, in Settings → Workspace → General, is always black on white with its quiet zone, in dark mode too, because cameras read it best that way ([04](04-identity-and-access.md#another-device)). | Phone app |
| Sign in | "Sign in with Renown" (`primary`, `lg`). A home that refuses the account shows "This Switchboard doesn't accept new accounts. Ask its operator to add your address." under the URL field. | M0 |
| No connection on first run | An empty state in place of the steps: "Sign-in needs a connection once", one line ("After the first sign-in, Issueyard works offline."), and Retry (`primary`). Nothing else is offered. | M0 |
| Your name | A steps line (Sign in ✓ · Your name · Workspace), "What should teammates call you?", "Your name shows on issues, comments and mentions.", and one required field, "Your name" (a display name, [03](03-domain-model.md#account-issueyardaccount)), whose "required" marker stays out of its accessible name, prefilled with the Renown username. Under it, "How teammates will see you": the sidebar row with the identicon, a comment header, a mention chip and the handle, which follow the field as the user types and read "Your name" in muted italic while it is empty. The preview isn't a live region. Continue (`primary`, `lg`) is off until the name passes the display-name rule; a refusal shows under the field and focus returns to it. Continue waits only for the home. Then "Signed in with Renown · Sign out". An account from before names, sent here by the shell, sees "Add your name", "Issueyard now shows names instead of wallet addresses.", no steps line, no handle in the preview, and "Continue to *workspace*". When the home can't be reached, its failure page offers **Continue without a name for now** beside Retry. | M9 |
| Create workspace | Name and slug; "Create workspace" (`primary`). The slug's pattern is checked as the user types; whether it is free is checked on submit, and `SLUG_TAKEN` shows under the field ([18](18-index-api.md#administrative-mutations)). Shown to an account with no membership. | M1 |
| Join with an invite link | A field for the link, under Create workspace as a ghost link. | M8 |

Core's root gate doesn't show on a signed-out desktop (§2, Q33), so the Sign in step is ours. A Connect whose backend is a Switchboard, such as the hosted one, can still show core's gate; it takes our tokens.

The invite page (`/invite/$token`) shows the workspace tile, role, inviter, and Accept (`primary`) after sign-in. Until the account has loaded it shows the loading line, not Accept, so an account without a name can't join without one. An account without a name sees the name step there instead, with the workspace and inviter above it, the steps line ending in Join, the preview titled "How *workspace* will see you", and **Join workspace**, which saves the name and accepts. In a browser it also offers **Open in the desktop app**, which opens the deep link `issueyard://invite/<token>?owner=<owner URL>`. The desktop app shows the same page for that link, names the owner URL and asks before it contacts it ([04](04-identity-and-access.md#invitations)). An expired, spent or revoked link shows its state and no Accept. As built (2026-12-06), the desktop shell registers no `issueyard://` scheme (B10, [13](13-open-questions.md#platform-defects-found-on-630-dev17)), so the link does nothing at the OS level. The in-app route `/invite/$token`, with `?owner=<url>` for the desktop form, is built and tested; it accepts only an `https` or `127.0.0.1` owner URL.

### 5.11 Member profile card

A popover that opens from a mention chip, and from an avatar in the activity, the assignee list or Manage watchers. `popover` surface, `elevation-overlay`, `rounded-lg`, 288 px, `p-4`.

- A 40 px avatar, the display name (`text-sm font-medium`), then `@handle` and the short address with a copy button (`text-xs muted-foreground`).
- A role pill (`muted`, `rounded-sm`), and the GitHub mark with the login when the member has one mapped.
- A former member shows "Former member" in place of the role, with the avatar at 60% opacity.
- An agent's card has the square bot avatar, the agent's label, "for Alice" and its access level. It has no address row.
- It has no actions beyond copy. It closes on Escape or an outside click, and focus returns to the chip or avatar that opened it.

### 5.12 Login page

When the session ends ([04](04-identity-and-access.md#sign-in)), this page takes the app's place on the same URL. It has no route of its own. It uses the onboarding page's wallpaper and card (§5.10) and fades in over 200 ms. The heading takes the focus when the page opens and when its step changes.

From the top: the app icon over the product name; the heading (`text-lg`, semibold) and one line (`text-sm`, `muted-foreground`), both centered; a tile with the last account's identicon at 32 px, its name and its workspace; then the buttons (`lg`, full width). Without a recorded name there is no tile, because an address isn't a label.

| State | Heading and line | Actions |
|---|---|---|
| Expired | "Your session expired". "Sign-ins last 7 days. Sign in again to carry on where you left off." | Sign in with Renown (`primary`) |
| Signed out | "You're signed out". "Sign in to open your workspaces." | Sign in with Renown (`primary`) |
| Renown can't be reached | "You're offline". "Your session expired, and signing in needs a connection. Your work is saved on this device." After a sign-out the first clause is left out. | Retry (`primary`); "Checking the connection…" with a spinner while it asks |
| Waiting, on the desktop | "Finish signing in on Renown". "Renown opened in your browser. Approve the sign-in with your wallet, then come back here." A spinner at the end of the tile. | Open the page again (`outline`), Cancel (`ghost`) |
| Leaving, in a browser | "Opening Renown". "Approve the sign-in there. You come back to this page when it's done." | None. The sign-in button is back after 10 seconds, for a page that never left |
| Not finished | The expired or signed-out state, with "The sign-in wasn't finished. Try again." under the tile | Sign in with Renown (`primary`) |

In a browser without a Switchboard of its own, **Use another account** (`link`) opens a form with the Home URL and a way back. A desktop install belongs to one account, so it offers none.

After the sign-in the app shows the same page, with a toast: "Signed in. You're back where you left off", or "Signed in" after a sign-out.

The prerendered loading screen is the app's skeleton. When the recorded session has ended, a script in `index.html` covers it with the app icon on the page's background, so the app never shows before the login page.

## 6. Route map

TanStack file routes under `ui/routes/`, the folder the `connect` host selects with `runner.routes` (`hosts/connect/routes/` stays empty, [02](02-architecture.md#hosts)). Files in `_app/` render inside our shell; files outside it are full pages. URLs drop the `_app` segment.

| URL | File | Screen |
|---|---|---|
| `/` | `_app/index.tsx` (override) | Redirect to the last workspace, else `/onboarding`. Must not redirect during the build-time prerender; it renders the pending shell until drives arrive. |
| `/onboarding` | `onboarding.tsx` | First run: where the account lives, sign in, create or join a workspace (§5.10) |
| `/invite/$token` | `invite/$token.tsx` | Accept an invite. The desktop app registers the `issueyard://` scheme and opens `issueyard://invite/<token>?owner=<owner URL>` on this route, with the owner URL as `?owner=` ([04](04-identity-and-access.md#invitations)). |
| `/d/$driveSlug`, `/d/$driveSlug/$nodeSlug` | `_app/d/$driveSlug.tsx` (override, spreading Connect's `options`). Connect's node route stays mounted under it and never renders: the build can't override both (§6.3) | Redirect: a workspace drive to `/$workspace`, a restricted project drive to `/$workspace/$projectKey`, an issue or plan node (`useDriveRouteData().documentId`) to its page; anything else is not found |
| `/settings`, `/settings/*` | `_app/settings.tsx` (override, `beforeLoad` redirect) | Redirect to `/$workspace/settings/general` of the last workspace, else `/`. Connect's own settings tabs (the generic plugin's) stay available in the `dev` host. |
| unknown paths | `_app/$.tsx` (override) | Not found, inside the shell |
| `/$workspace` | `_app/$workspace.tsx` (layout, which also renders the index, §6.3) | Layout resolves the slug (waits for drives, and for an attach of that workspace still in flight, else `notFound()`). A failed attach renders an error with Retry. It validates `?issue=` and renders the side panel. At its own URL it redirects to the last project board, else My issues (M2; the M1 behavior is in §4.2) |
| `/$workspace/my` | `_app/$workspace/my.tsx` | My issues |
| `/$workspace/all` | `_app/$workspace/all/index.tsx` | All issues |
| `/$workspace/all/view/$viewId` | `_app/$workspace/all/view/$viewId.tsx` | Saved workspace-scoped view |
| `/$workspace/inbox` | `_app/$workspace/inbox.tsx` | Inbox (`?item=<notification id>` selects an item, [11](11-notifications-and-dashboards.md#inbox)) |
| `/$workspace/dashboards` | `_app/$workspace/dashboards/index.tsx` | Redirect to the last or first dashboard, else to `overview` |
| `/$workspace/dashboards/overview` | `_app/$workspace/dashboards/overview.tsx` | The built-in Overview, shown while the scope has no dashboard document; otherwise a redirect to the last or first dashboard ([11](11-notifications-and-dashboards.md#dashboards-page)) |
| `/$workspace/dashboards/$dashboardId` | `_app/$workspace/dashboards/$dashboardId.tsx` | Dashboard |
| `/$workspace/initiatives` | `_app/$workspace/initiatives/index.tsx` | Initiative list (`?status=`) |
| `/$workspace/initiatives/$initiativeId` | `_app/$workspace/initiatives/$initiativeId.tsx` | Initiative detail (`?tab=`) |
| `/file/$fileId` | `_app/file/$fileId.tsx` | Opens the issue that holds an attachment linked from a GitHub issue: asks the owner for the issue (`GET files/<opaque id>`, [08](08-github-sync.md#body-rendering)) and redirects to it, or shows not found. Hosted Connect only (M8) |
| `/$workspace/issue/$issueKey` | `_app/$workspace/issue/$issueKey/index.tsx` | Full-page issue |
| `/$workspace/issue/$issueKey/plans/$planNumber` | `_app/$workspace/issue/$issueKey/plans/$planNumber.tsx` | Plan page |
| `/$workspace/settings/<section>` | `_app/$workspace/settings.tsx` (layout; its own URL redirects to `general`), `settings/{general,members,invites,agents,github,projects,profile}.tsx` (the workspace door), `settings/{preferences,notifications,my-agents,devices,appearance,backup,about}.tsx` (the account door), and `settings/{desktop-notifications,home}.tsx`, which redirect to `notifications` and `devices` | Settings in two doors (§5.9). The section decides the door. The account door's pages read and write the account document on the home, or this device's own state |
| `/$workspace/$projectKey` | `_app/$workspace/$projectKey.tsx` (layout: resolves the key, else `notFound()`; renders the index, §6.3) | Project board ("All" tab) |
| `/$workspace/$projectKey/view/$viewId` | `_app/$workspace/$projectKey/view/$viewId.tsx` | Saved project view |
| `/$workspace/$projectKey/cycles` | `_app/$workspace/$projectKey/cycles/index.tsx` | Cycle list |
| `/$workspace/$projectKey/cycles/$cycleId` | `_app/$workspace/$projectKey/cycles/$cycleId.tsx` | Cycle detail (`?tab=issues` or `?tab=progress`; default `issues`) |
| `/$workspace/$projectKey/dashboards`, `/$workspace/$projectKey/dashboards/overview`, `/$workspace/$projectKey/dashboards/$dashboardId` | `_app/$workspace/$projectKey/dashboards/index.tsx`, `dashboards/overview.tsx`, `dashboards/$dashboardId.tsx` | Project dashboards, with the same `overview` rule as the workspace's ([11](11-notifications-and-dashboards.md#dashboards-page)) |
| `/$workspace/$projectKey/initiatives` | `_app/$workspace/$projectKey/initiatives.tsx` | The initiative list filtered to the project ([09](09-planning.md#initiatives-list)) |
| `/$workspace/$projectKey/settings/<section>` | `_app/$workspace/$projectKey/settings.tsx` (layout; its own URL redirects to `general`), `settings/{general,statuses,labels,repositories,automation,features}.tsx` | Project settings |

Parameters:

- `$issueKey` is canonical `KEY-n` (`IY-42`). The route also accepts a document id (provisional issues) and a moved issue's old key, and replaces the URL with the canonical key once resolved. `$planNumber` is the plan number (`1`); `P1` redirects to `1`.
- `?issue=<key>` opens the side panel on any workspace screen.
- `?newIssue=1` opens the new-issue dialog on any workspace screen, with optional `project` (key), `title` and `description` ([05](05-issues.md#prefill)).
- View filters, layout and display are not URL parameters in v1 ([06](06-views-and-navigation.md#later)); a saved view's URL carries only its id.
- `?item=<id>` on the inbox, `?tab=` on the cycle and initiative details and `?status=` on the initiative list belong to their own route. They are dropped on navigation to another route, and each route types them with `validateSearch`; an unknown value falls back to the default.
- `overview` is a static segment, so it ranks above `$dashboardId`. Dashboard ids are document ids and never equal it.
- Connect's global parameters (`theme`, `embed`, `driveUrl`, `LOG_LEVEL`, `reactorWorker`, `FEATURE_*`) pass through; our shell ignores `embed` (§4.2). Connect also owns `?modal=`, `?history`, `?historyPage` and `?devtools`; Issueyard never uses those names. Only the global parameters survive navigation on their own: every `Link` carries `issue` (and `newIssue`) in its `search` when it must persist ([06](06-views-and-navigation.md#issue-open-mode)).

### 6.1 Reserved names

TanStack ranks static segments above params and matches case-insensitively, so some names cannot be used:

- **Workspace slugs** (pattern `^[a-z][a-z0-9-]{1,39}$`) may not be: `d`, `settings`, `invite`, `onboarding`, `file`, `w`, `api`, `graphql`, `mcp`, `assets`, `static`, `fonts`, `icons`, `health`, `login`, `logout`, `new`, `admin`. This spec owns the list.
- **Project keys** may not be the second-level static segments that fit the key pattern: `MY`, `ALL`, `INBOX`, `ISSUE`, `SETTINGS`, `DASHBOARDS`.

### 6.2 Spike before committing to root-level `$workspace`

The research inferred, but did not test, that `_app/$workspace` at the root coexists with Connect's routes. A one-hour spike in M0 (Q1) runs seven checks, with stub routes:

1. `/d/<slug>`, `/settings` and `/settings/packages` still reach Connect's routes or our overrides.
2. `/nope` reaches `$workspace`, whose `notFound()` renders our not-found page in the shell; a deep unknown path reaches `_app/$.tsx`.
3. `ph run connect build` passes (only identical URL strings fail it) and the prerendered loading screen at `/` still renders.
4. A cold deep link to `/acme/IY` waits for drives (`context.arrivals.isPending()`) instead of showing not found.
5. Static-segment matching is case-insensitive (`/acme/MY` hits `my`), confirming the reserved keys.
6. That nothing from `ui/routes/` reaches other Connects: `ph build` offers only `hosts/connect/routes/`, which stays empty, so the built package's manifest must list no routes. A root-level `$workspace` route offered to the `dev` host or a stock Connect would catch every single-segment path there.
7. That the `_app.tsx` shell and the `_app/` overrides work from the `runner.routes` folder, not only from `hosts/connect/routes/`, and that the theme in `ui/style.css` reaches the page and the prerendered loading screen.

If check 1 or 2 fails, every workspace route moves under `_app/w/$workspace/` (URLs gain a `/w` prefix) and the reserved slug list is dropped. If check 7 fails, the shell and overrides move back to `hosts/connect/routes/`, the theme moves to `hosts/connect/style.css`, and the pages stay in `ui/routes/`. Nothing else in this map changes. Record the result in [13-open-questions.md](13-open-questions.md).

**Result (Q1, [docs/spikes/q01](../spikes/q01/README.md)):** all seven checks pass on 6.3.0-dev.17. Workspace routes stay at the root.

### 6.3 Build limits on 6.3.0-dev.17

`ph run connect build` (builder-tools) refuses two shapes, so the map above avoids them:

- **No layout with an `index.tsx` at the same URL.** Its check against shadowing Connect's URLs drops the trailing slash, so `$workspace.tsx` and `$workspace/index.tsx` count as one URL and fail the build. A layout renders its index itself: `LayoutOutlet` (`ui/shell/layout-outlet.tsx`) shows the child route, or the index page when none matches. A layout whose index only redirects does it in `beforeLoad` when the location is its own URL (`isLayoutUrl`).
- **No override of Connect's node route beside the drive route's.** Overriding `_app/d/$driveSlug.tsx` mounts Connect's `_app/d/$driveSlug/` folder whole, so a project `{-$nodeSlug}.tsx` collides with Connect's file.

## 7. Accessibility and responsiveness

- **Focus:** every interactive element shows `ring-[3px] ring-ring/50` on `:focus-visible`, never removed without a replacement. The ring meets Lc ≥ 30 on every surface in both themes. Opening the side panel moves focus to its title; Escape closes it and returns focus to the card or row that opened it. The side panel is `role="dialog"` with `aria-modal="false"`; dialogs trap focus.
- **Keyboard:** all actions are reachable without a mouse, including card moves through the context menu. `Mod+B` toggles the sidebar; the rest of the shortcut set is in [06-views-and-navigation.md](06-views-and-navigation.md). Shortcuts never fire while typing in an input or editor.
- **Semantics:** the sidebar is a `nav`, the header a `banner`, the page `main`. Icon-only buttons have an `aria-label` and a tooltip. Status, priority and health are never shown by color alone: each has an icon shape or text.
- **Contrast:** token pairs meet the APCA targets in §1 in both themes; any new token pair is added to the contrast test (criterion 3).
- **Reduced motion:** animations use `motion-safe:`; under `prefers-reduced-motion` the panel, sheets and dialogs appear without sliding or zooming, and the agent "Working" chip shows a green dot instead of its moving sheen.
- **Widths:** v1 targets 1024 px and wider. From 768 to 1023 px the sidebar starts collapsed to the rail and the full-page issue keeps properties under the title. Below 768 px the sidebar becomes an 18rem sheet (`elevation-side-panel`), the side panel and dialogs take the full width, the inbox shows one pane, and board drag and drop is off below 640 px. A real mobile layout is Later.

## 8. Acceptance criteria

Each criterion starts with the milestone that delivers it ([build order](README.md#build-order)); `[manual]` marks one that can't run in CI.

1. [M2] **Visual parity.** At 1440×900, in light and dark, screenshots of the board (3 columns, 6 cards), the issue side panel and the workspace General settings page differ from the stored reference screenshots by at most 0.5% of pixels ([16](16-testing-and-verification.md#ci-jobs)). Each reference is captured at the exit of the milestone that builds its screen (the panel and the settings page in M1, the board in M2) and approved by the product owner against It's a Plan's work items board, issue panel and project General settings ([16](16-testing-and-verification.md#reference-screenshots)); the panel and settings comparisons run from M1. The test also reads from the DOM: header 48 px; sidebar 256 px on `--sidebar`; column 348 px on `--iy-kanban-column`; card padding 12 px, radius 8 px, no border; panel 720 px on `--card` with the side-panel shadow; settings measure 768 px with an 11rem control column. Differences beyond the threshold are limited to content and the brand, and need a reference the product owner approved again.
2. [M0] **Token coverage.** A test parses `style.css` and `ui/style.css` and fails if any token in §3.1, §3.2 or §3.4 lacks a `:root` value, lacks a `:root.dark` value where its dark value differs, or does not match the table; or if any `ui/` file uses a Tailwind palette color class.
3. [M0] **Contrast.** A test computes APCA Lc for: `foreground` and `muted-foreground` on `background`, `card`, `popover`, `sidebar`, `kanban-card`; `primary-foreground` on `primary`; `destructive-text` on `background`, `card`, `kanban-card`, `overdue`; `warning` on `background`; `ring` on `background` and `card`; `health-on-track`, `health-at-risk` and `health-off-track` on `background` and `card`, as non-text UI. It fails below the §1 targets.
4. [M0] **One build.** The built page has one `utilities` layer, and CI fails on an import of a compiled stylesheet.
5. [M0] **Dark mode.** Switching the theme menu changes every surface, including Connect's login modal, a core confirmation, the auth gate and the 404; nothing keeps a light background. System follows the OS. The choice survives a reload and applies to other open tabs.
6. [M0] **Font.** The string `Il1 0O` renders with the open `l` (cv05), the flat-topped `1` (cv08) and a slashed zero; the test rasterizes the string and compares it with reference glyph images.
7. [M1] **No Connect chrome.** The `connect` host shows no generic sidebar, home cards or drive views; `/d/<workspace drive>` lands on `/$workspace`; `/settings` redirects.
8. [M2] **Keyboard and motion.** Every control in the shell, board, panel and settings is reachable by Tab with a visible ring in both themes; with reduced motion on, nothing slides or zooms.
9. [M2] **Narrow width.** At 800 px the sidebar is a rail; at 700 px it is a sheet; no page scrolls horizontally except the board and timeline tracks.
10. [M0] **Loading screen.** The prerendered `index.html` shows the shell skeleton in our theme with no flash of Connect's default colors.
11. [M1] **First run.** A fresh desktop install with a connection shows the **This device only** tile and, after sign-in, the create-workspace page; with no connection it shows "Sign-in needs a connection once" with Retry and nothing else.
12. [M8] **Home choice.** The first-run page also offers **Connect to a home Switchboard**, and its URL field is empty in every build.
13. [M8] **Invite link.** `/invite/<token>` in a browser and `issueyard://invite/<token>?owner=<owner URL>` in the desktop app show the same invite page; the desktop app names the owner URL and contacts it only after the user confirms.
14. [M8] **Trusted-team mode.** With `trustedTeamMode` reported, Workspace → Members shows the advisory banner, no role control offers Guest, and the create-project dialog has no Restricted switch. Without it, none of the three applies.
15. [M6] **Auto-watch placement.** Your profile holds the member's Auto-watch, General holds the workspace default for owners and admins, and Account → Notifications holds neither; the member's control is disabled while the owner can't be reached.
16. [M1] **Workspace switcher.** In a workspace with more than three projects, a project opened from the switcher is first under Recently opened after a reload (`recentProjects`); a workspace row shows the role its rosters give the user; no row shows a last-active time.
17. [M5] **Planning looks.** The three health badges render a dot in their token color with the label in `foreground`; the burn-up draws its series with the marks of §3.8 in both themes; a cycle detail opened with `?tab=progress` shows Progress after a reload.
18. [M6] **Routes.** `/$workspace/dashboards/overview` renders the built-in Overview while the scope has no dashboard and redirects once it has one; `/$workspace/inbox?item=<id>` opens the inbox with that item selected.
19. [M8] **Workspace move entry.** Workspace → General offers **Move workspace to a cloud home** only to an owner, on the desktop that owns the workspace, when the account's home is a hosted Switchboard.
20. [M2] **First project in the shell.** With no open project, the sidebar's Projects group shows "No projects yet" for every role, and a New project action for an owner or admin only. The rail shows neither. The switcher's projects panel ends with New project for an owner or admin of the workspace shown, including one this Connect has attached, and shows none for a member or for a workspace it hasn't attached.
21. [M2] **Unattached workspace.** Clicking a workspace this Connect has not attached opens `/$workspace` before the attach finishes. The layout shows its loading state while the attach is pending and the workspace once the drive arrives. A rejected attach shows an error with Retry.
22. [M1] **Settings back link.** On a workspace settings page the sidebar reads "Back to" the workspace's name, and on a project settings page the project's name.
23. [M2] **Project order.** Dragging a project row in the sidebar's Projects group to another place shows the new order at once, without opening the project, and the order is the same after a reload (`projectOrder`). Projects missing from the saved order follow it, starred first, then by name. In the rail the rows don't drag.
24. [M1] **Two settings doors.** The sidebar's Settings row opens the workspace door and the account menu's Account settings opens the account door. Each door's nav lists only its own sections and ends with a link to the other door. The breadcrumb reads `Settings › <section>` in the workspace door and `Account › <section>` in the account door, and every workspace and account settings page shows its scope chip.
25. [M9] **Login page.** With a recorded session that ended, no frame from the start of the load shows the sidebar or "Page not found", except on the way back from Renown, where the app loads while the sign-in is checked. An open dialog doesn't show over the login page. With Renown unreachable the page offers only Retry.

## 9. Later

- The six extra palettes (GitHub, Nord, Catppuccin, One, Tomorrow, Nightfox) and a custom palette built from accent, background and contrast.
- Right-to-left layout and localization.
- Mobile layout (bottom navigation, one-column board, touch drag).
- WIP-limit column tints (`kanban-column-wip-destructive`, `kanban-column-wip-warning`), with WIP limits.
- Pinned board columns ([06](06-views-and-navigation.md#later)); their tokens are defined now.
- Moving a workspace back to a desktop or between two hosted Switchboards, and workspace export and import. Moving from a desktop to a cloud home is v1 (§5.9).
- Docs rail and notes canvas looks, with those features.
- Rebindable shortcuts and an onboarding tour.
