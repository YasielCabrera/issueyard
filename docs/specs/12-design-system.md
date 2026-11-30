# Design system

This spec says how ticket-landia looks: the principles, the tokens, how they are wired into our Connect host, the app shell, the layout of each screen, and the URL map. Behavior (what a control does, what data a list shows) belongs to the feature specs: [05-tickets.md](05-tickets.md), [06-views-and-navigation.md](06-views-and-navigation.md), [07-plans.md](07-plans.md), [08-github-sync.md](08-github-sync.md), [09-planning.md](09-planning.md), [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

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
| Neutral surfaces | Grayscale with no hue. The page is never pure white or pure black. Color appears only for meaning: status, priority, labels, errors, selection. |

## 2. Implementation in Powerhouse

ticket-landia runs as our own Connect host ([architecture](02-architecture.md#hosts)): `hosts/connect/routes/_app.tsx` is the shell, the `generic` plugin is removed, and our routes live in `hosts/connect/routes/_app/`. Connect's root (`__root.tsx`) stays: it sets the theme class, the title, the sign-in gate (`BackendAuthGate`) and the modal outlet. Our tokens style that root and its modals too.

### 2.1 Files

There is one Tailwind v4 build per page. It is made from two files.

| File | Ships with the package | Holds |
|---|---|---|
| `style.css` (package root) | Yes, as `dist/style.css` in the `external-packages` layer | Connect's layer order; `@import "tailwindcss"`; `@import "@powerhousedao/connect/tailwind.css"`; `@import "tw-animate-css"` (shadcn's enter/exit classes; the design system has no animation plugin). Our own tokens, namespaced `--tl-*`, with light values on `:root` and dark values on `:root.dark`. An `@theme inline` block that maps each `--tl-*` color to a Tailwind color (`--color-kanban-card: var(--tl-kanban-card)`). `@utility elevation-*` classes for shadows. Editor content typography (`.tl-md`) in `@layer components`. |
| `hosts/connect/style.css` | No; this Connect only | The theme. `@import "inter-ui/inter-variable.css"`. `@theme static` with `--font-sans`, the `--radius-*` scale and the `--text-*--line-height` overrides. `:root` and `:root.dark` values for the shadcn token names the design system already uses, plus `--radius`. Global rules outside any `@layer`: `html` font features, scrollbars, floating-surface shadows, dialog shadows, alert borders. |
| `components.json` | No | shadcn config: style `new-york`, base color `neutral`, CSS variables on, icon library `lucide`, CSS file `style.css`, aliases into `ui/`. |
| `ui/components/` | Yes | shadcn components, kept as the CLI generates them. Theming happens through tokens and the global `[data-slot=…]` rules, so components can be re-added without merging. |
| `ui/shell/`, `ui/screens/` | Yes | Our shell parts (sidebar, header, side panel, banners, command palette) and screen components. Route files stay thin and render these. |

Why two files: package tokens are namespaced so that a stock Connect that loads our package is not re-themed; the shadcn names (`--background`, `--primary`, …) are Connect's own theme and are only set in our host file.

Rules:

- **Never import a compiled stylesheet** (`@powerhousedao/connect/style.css`, any package's `dist/style.css`). A second build re-emits the utilities in a different order. CI fails if `style.css` or `hosts/connect/style.css` imports either.
- **Set every semantic token twice**, on `:root` and on `:root.dark`. A `:root` value alone ties with the design system's `.dark` block, comes later, and wins in dark mode too. `:root.dark` (specificity 0,2,0) beats the design system's `.dark` (0,1,0).
- **Theme variables go in `@theme static`** in the host file. Without `static`, Tailwind drops a theme variable that only the package's classes use, and those classes fall back to the defaults.
- **Use semantic tokens only.** The design system redefines Tailwind's palette (`--color-gray-*`, `--color-red-*`), so classes like `bg-gray-100` do not mean what Tailwind's docs say. Components use `bg-background`, `text-muted-foreground`, `bg-kanban-card` and so on.
- **Shadows are custom properties plus `@utility` classes** (`elevation-overlay { box-shadow: var(--tl-shadow-overlay) }`). Tailwind inlines `--shadow-*` theme values at build time, so a dark override of a theme shadow would never apply.
- **shadcn tokens map without changes.** The design system's `theme.css` already maps `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--chart-1..5` and `--sidebar-*` to `--color-*`. Connect core's `--ph-core-bg/fg/muted/border/hover/danger` derive from the same names, so the root, the 404, the auth gate and core modals follow our theme. Only `--radius` is missing; the host file adds it.
- **Tokens we leave alone:** `--info`, `--success`, `--hover`, `--active`, `--disabled` and `--destructive-foreground` keep the design system's values. Our UI does not use them except `--destructive-foreground` (white label on a destructive button), which is correct as is.
- **Remove `ph-default-styles`.** The codegen editor template wraps content in it, which restyles headings and inputs. Delete the wrapper from `editors/ticket`, `editors/plan` and `editors/workspace-app`.
- **Core modals** (`login`, `createDocument`, confirmations) get our dialog look through `staticData.modalFrame` on the `_app` route, rendered with core's `ModalDialog`. Our own dialogs use shadcn `Dialog`, not `ModalDialog`; do not open Radix popovers from inside a core modal, because a native modal dialog sits in the browser's top layer above them.

### 2.2 Components and icons

- shadcn components to add: `button`, `input`, `textarea`, `label`, `select`, `checkbox`, `switch`, `radio-group`, `toggle-group`, `tabs`, `dropdown-menu`, `context-menu`, `popover`, `tooltip`, `dialog`, `sheet`, `command`, `sidebar`, `avatar`, `badge`, `separator`, `skeleton`, `breadcrumb`, `kbd`, `progress`, `calendar`, `alert`, `sonner`, `chart`.
- After `shadcn add`, review the diff to `style.css`: the CLI may append token blocks. Tokens belong in the host file; delete what it adds.
- Use the same Radix, `cmdk`, `class-variance-authority`, `tailwind-merge` and `lucide-react` versions as `@powerhousedao/design-system` where they overlap, so the page loads one copy.
- Icons are `lucide-react`, 16 px in chrome (`size-4`), 14 px in rows and pills (`size-3.5`), 10 px inside meta pills (`size-2.5`), stroke width default. Status and priority icons are our own small SVG components (below), not lucide. The GitHub mark is our own SVG, since lucide's brand icons are deprecated.
- `@powerhousedao/design-system` is optional; use it only for `RevisionHistory` (plan and ticket history).

### 2.3 Fonts

Connect self-hosts Inter through `@fontsource-variable/inter`, renamed "Inter". It's a Plan reports that this build (taken from Google Fonts) lacks the `cv05` and `cv08` character variants, which separate `l`, `I` and `1`. We therefore load the upstream build (`inter-ui`, family `InterVariable`) in the host file and set `--font-sans: "InterVariable", "Inter", sans-serif`. The `html` element gets `font-feature-settings: "cv05" 1, "cv08" 1, "zero" 1` (slashed zero). If the M0 check (acceptance criterion 6) shows Connect's Inter renders all three features, drop `inter-ui`.

### 2.4 Dark mode

- The `.dark` class on `<html>` switches themes. Connect's root calls `initTheme()`; we only read and write it.
- `useTheme()` from `@powerhousedao/reactor-browser` gives light, dark or system, persists the choice and syncs it across tabs. The header's theme menu uses it. The `?theme=` global query parameter still works.
- Pass the resolved theme to `sonner`'s `Toaster` and to chart components.
- Writes to `user_preferences.theme` ([domain model](03-domain-model.md#index-tables)) are for a new device's first load; `useTheme()` stays the source of truth on a device.

## 3. Tokens

### 3.1 Theme tokens (`hosts/connect/style.css`)

| Token | Light (`:root`) | Dark (`:root.dark`) | Use |
|---|---|---|---|
| `--background` | `oklch(0.985 0 0)` | `oklch(0.185 0 0)` | Page |
| `--foreground` | `oklch(0.18 0 0)` | `oklch(0.965 0 0)` | Body text |
| `--card` | `oklch(0.998 0 0)` | `oklch(0.225 0 0)` | Ticket side panel, raised surfaces |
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
| `--tl-destructive-text` | `destructive-text` | `var(--destructive)` | `oklch(0.82 0.13 20)` | Small red text: overdue date, error counts |
| `--tl-rail` | `rail` | `color-mix(in oklab, var(--background) 55%, var(--sidebar))` | same formula | Secondary column: plan comment rail, inbox list |
| `--tl-kanban-column` | `kanban-column` | `oklch(0.945 0 0)` | `oklch(0.16 0 0)` | Board column |
| `--tl-kanban-column-raised` | `kanban-column-raised` | `oklch(0.958 0 0)` | `oklch(0.19 0 0)` | Pinned column (Later, [06](06-views-and-navigation.md#later)) |
| `--tl-kanban-card` | `kanban-card` | `oklch(0.972 0 0)` | `oklch(0.215 0 0)` | Card |
| `--tl-kanban-card-hover` | `kanban-card-hover` | `oklch(0.995 0 0)` | `oklch(0.25 0 0)` | Card hover (background only, never the border) |
| `--tl-kanban-card-blocked` | `kanban-card-blocked` | `oklch(0.968 0.013 15)` | `oklch(0.215 0.03 10)` | Card of a ticket blocked by an open ticket (rose, same lightness) |
| `--tl-kanban-card-blocked-hover` | `kanban-card-blocked-hover` | `oklch(0.984 0.008 15)` | `oklch(0.25 0.034 10)` | |
| `--tl-kanban-card-selected` | `kanban-card-selected` | `oklch(0.925 0.04 265)` | `oklch(0.31 0.07 266)` | Multi-selected card or row (blue tint); overrides hover |
| `--tl-row-blocked` | `row-blocked` | `oklch(0.978 0.01 15)` | `oklch(0.2 0.024 10)` | Blocked table row |
| `--tl-row-blocked-hover` | `row-blocked-hover` | `oklch(0.963 0.014 15)` | `oklch(0.235 0.03 10)` | |
| `--tl-overdue` | `overdue` | `color-mix(in oklab, var(--destructive) 9%, var(--tl-kanban-card))` | same with 12% | Overdue date pill fill |
| `--tl-priority-urgent` | `priority-urgent` | `#f2683c` | `#f2683c` | |
| `--tl-priority-high` | `priority-high` | `#f97316` | `#f97316` | |
| `--tl-priority-medium` | `priority-medium` | `#eab308` | `#eab308` | |
| `--tl-priority-low` | `priority-low` | `#6b7280` | `#9ca3af` | |
| `--tl-priority-none` | `priority-none` | `var(--muted-foreground)` | same | Ours |

### 3.3 Status, priority and label colors

Status colors are data on each `Status` ([domain model](03-domain-model.md#project-ticket-landiaproject)), used as stored in both themes. New projects are seeded with:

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

### 3.4 Shadows

Defined on `:root` and `:root.dark` in `style.css`, used through `elevation-*` utilities.

| Token / utility | Light | Dark | Used by |
|---|---|---|---|
| `--tl-shadow-overlay` / `elevation-overlay` | `0 12px 28px -8px rgb(0 0 0 / .18), 0 4px 10px -4px rgb(0 0 0 / .1)` | `0 18px 40px -12px rgb(0 0 0 / .7), 0 6px 16px -6px rgb(0 0 0 / .55)` | Dropdown and context menus, select, popover, combobox, tooltip |
| `--tl-shadow-modal` / `elevation-modal` | `0 32px 64px -16px rgb(0 0 0 / .28), 0 12px 24px -12px rgb(0 0 0 / .16)` | `0 40px 80px -20px rgb(0 0 0 / .85), 0 16px 32px -16px rgb(0 0 0 / .7)` | Dialogs, sheets, command palette, core modal frame |
| `--tl-shadow-side-panel` / `elevation-side-panel` | `0 0 28px 6px rgb(0 0 0 / .16)` | `0 0 28px 8px rgb(0 0 0 / .65)` | Ticket side panel, narrow sidebar sheet |
| `--tl-shadow-pinned-column` / `elevation-pinned-column` | `0 0 18px 2px rgb(0 0 0 / .16)` | `0 0 20px 4px rgb(0 0 0 / .6)` | Pinned board column (Later) |
| `--tl-shadow-tile` / `elevation-tile` | `0 1px 2px rgb(0 0 0 / .04), 0 6px 16px -10px rgb(0 0 0 / .14)` | `inset 0 1px 0 rgb(255 255 255 / .04), 0 8px 20px -12px rgb(0 0 0 / .6)` | A card on the page: onboarding choices, empty states |
| `--tl-shadow-tile-hover` / `elevation-tile-hover` | `0 2px 4px rgb(0 0 0 / .05), 0 16px 32px -14px rgb(0 0 0 / .22)` | `inset 0 1px 0 rgb(255 255 255 / .06), 0 18px 36px -14px rgb(0 0 0 / .75)` | Hover of the above |

Global rules in the host file, outside `@layer` so they beat utilities: elements with `data-slot` `dropdown-menu-content`, `dropdown-menu-sub-content`, `context-menu-content`, `context-menu-sub-content`, `select-content`, `popover-content` and `tooltip-content` get the overlay shadow and a border color of `color-mix(in oklab, var(--border) 55%, transparent)`; `dialog-content` and `sheet-content` get the modal shadow; `alert` gets `border-width: 0`; the Radix popper wrapper of a tooltip gets `pointer-events: none`.

### 3.5 Typography

Font sizes are Tailwind's; line heights replace Tailwind's defaults (set in `@theme static`).

| Step | Size | Line height | Tracking | Used for |
|---|---|---|---|---|
| `text-[11px]` | 11 px | 1.5 | — | Card footer, kbd, version line |
| `text-xs` | 12 px | 1.5 | — | Identifiers, timestamps, meta pills, table secondary text, section labels |
| `text-sm` | 14 px | 1.5 | — | Default chrome: nav, menus, buttons, rows, card titles |
| `text-base` | 16 px | 1.6 | — | Plan body |
| `text-lg` | 18 px | 1.55 (`leading-snug` on titles) | — | Ticket and plan titles, new-ticket title |
| `text-xl` | 20 px | 1.4 | — | Cycle and initiative detail titles |
| `text-2xl` | 24 px | 1.25 | -0.01em | Settings and list page titles |
| `text-3xl` | 30 px | 1.15 | -0.02em | Dashboard numbers (`tabular-nums`) |
| `text-4xl` | 36 px | 1.1 | -0.025em | Onboarding heading only |

Weights: 400 body, 500 for buttons, active nav, column and section headings, 600 for titles. Identifiers (`TL-42`) are `text-xs text-muted-foreground tabular-nums`. Project key tiles use `font-mono` 10 px, weight 600, uppercase. Kbd: `font-mono text-[11px]` on `muted`, `rounded-sm`, `px-1.5 py-0.5`.

Editor content (`.tl-md`, Tiptap): `text-sm` with line height 1.857 (26 px), 1.667 inside table cells; 1em between blocks; 1.75em above and 0.4em below `h1`–`h3`; `h1` 1.25em, `h2` 1.125em, `h3` 1em, all weight 600 and line height 1.25; 0.25em between list items; tables with 1 px `border` cells and a `muted` header row; placeholder in `muted-foreground`; images at most 500×500 px in descriptions and 300×500 px in comments. On the plan page `.tl-md` is `text-base` with line height 1.75 (28 px).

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
| Ticket side panel | 720 px, at most 92vw; `px-8 pb-5` |
| Full-page ticket | Main column at most 48rem (`max-w-3xl`), `px-8 py-6` (`px-12` from 1280 px); properties sidebar 340 px (resizable 260–560) from 1280 px |
| Board | `p-4`, 12 px between columns; column 348 px wide, `p-2`, `rounded-md`; collapsed column 40 px; card `p-3`, `rounded-md`, 8 px between cards |
| Table | Row 40 px; title column `minmax(220px, 1fr)`; group header 32 px |
| Timeline | Label column 256 px (160–640); ticket row 36 px, group 32 px, sub-group 28 px, add row 28 px; day width 32 / 12 / 5 px at week / month / quarter zoom |
| Calendar | 7 × 6 month grid; Unscheduled panel 256 px at the start edge |
| Inbox | List pane at most 384 px (`max-w-sm`) |
| Dashboard grid | 12 columns, 40 px row unit, 24 px column gap, 16 px row gap; 2 columns below 768 px |
| Dialogs | Default 440 px; new ticket 640 px; large 860 px; command palette 512 px with a 48 px input row |
| Settings | Content at most 48rem, `px-8 py-10`; control column 11rem |
| Workspace switcher popover | 640 px: workspaces column 200 px, projects list the rest |

### 3.7 Layers and motion

| Layer | `z-index` | Elements |
|---|---|---|
| Content | auto | Pages |
| Sticky in-scroll | 10 | Table header, group headers, panel header, pinned column (Later) |
| Floating in page | 30 | Bulk action bar |
| Side panel | 40 | Ticket side panel |
| Overlays | 50 | Dialogs, sheets (including the narrow sidebar), popovers, menus, tooltips, command palette. All are Radix portals; a later portal stacks above an earlier one. |
| Toasts | sonner's own | Above overlays |
| Core modals | browser top layer | Connect's `ModalDialog` |

| Motion | Duration | Easing |
|---|---|---|
| Hover, color, background | 120 ms (cards), 150 ms (other) | `ease` |
| Menus, popovers, tooltips | shadcn defaults (fade and zoom 95%) | — |
| Dialogs | 200 ms fade and zoom | `ease-out` |
| Side panel, sheets | 250 ms slide from the end edge plus fade | `ease-out` |
| Reduced motion | All of the above become instant except opacity fades of 150 ms or less | — |

## 4. App shell

```text
┌────────────────────┬────────────────────────────────────────────────────────────────────┐
│ [▣] Acme        ⌄  │ [◧] │ ticket-landia › Bugs     [⌕ Search or run a command…  ⌘K] [+] [◐] (A) │ 48px
│────────────────────│────────────────────────────────────────────────────────────────────│
│ Inbox            3 │ [!] You're offline. Lists show the last sync.              Retry   │ banner
│ My tickets         │────────────────────────────────────────────────────────────────────│
│ All tickets        │ All  Bugs  Mine  +                                 Filter  Display │ view row
│ Dashboards         │────────────────────────────────────────────────────────────────────│
│ Initiatives        │ ┌Backlog 4───┐ ┌Todo 2──────┐ ┌In Progress 3┐        ┌────────────┐
│                    │ │ card       │ │ card       │ │ card        │        │ TL-42 ⋯ ⤢ ✕│
│ Projects           │ │ card       │ │            │ │ card        │        │ Title      │
│ ▾ [TL] ticket-land │ │            │ │            │ │             │        │ Description│
│     Board          │ │            │ │            │ │             │        │ Properties │
│     ★ Bugs         │ │            │ │            │ │             │        │ Activity   │
│     Cycles         │ └────────────┘ └────────────┘ └─────────────┘        │  720px     │
│ ▸ [API] Gateway    │                                                       └────────────┘
│ Settings           │
│────────────────────│
│ ● Synced           │
│ (A) Alice      ⌄   │
│ v1.0.0             │
└────────────────────┴───────────────────────────────────────────────────────────────────
```

### 4.1 Sidebar

shadcn `Sidebar` on `--sidebar`, 16rem, collapsible to a 3rem icon rail with `Mod+B` or the header trigger. The state persists per device through the component's `sidebar_state` cookie.

- **Header: workspace switcher.** A row with the workspace tile (icon or first letter on the workspace color, 24 px, `rounded-md`), the workspace name (`text-sm font-medium`) and a chevron. It opens a 640 px popover. Left column: the user's workspaces (tile, name, role), then Create workspace and Join with an invite link. Right column: the projects of the highlighted workspace that the user can read, with a search field, a sort menu (key, name, recently active), and groups Starred, Recently opened, All, Hidden. A project row shows a key tile (28 px, `font-mono` 10 px uppercase on `muted`), the name, `KEY · active 2h ago` in `text-xs muted-foreground`, and star and hide toggles on hover. Owners and admins see every restricted project, because they are in every project roster; members see only the restricted projects whose roster includes them.
- **Main group:** Inbox (unread count badge, `tabular-nums`), My tickets, All tickets, Dashboards, Initiatives. Initiatives shows when at least one visible project has `features.initiatives` on.
- **Projects group:** label "Projects", then one row per visible, non-archived, non-hidden project, starred first, then by name. A row is a 20 px key tile plus the name; a chevron expands it; a `⋯` button on hover opens Star, Hide, Project settings. Expanded children, indented: Board (the project root), the user's favorite views (one row each, with the view's icon), and Cycles when `features.cycles` is on. Which projects are expanded is per device (localStorage).
- **Settings** row (workspace settings) after the projects.
- **Footer**, top to bottom: sync status, account row, version.
  - Sync status: a 6 px dot and a `text-xs` line. "Synced" (dot `muted-foreground`), "Offline · changes saved on this device" (dot `warning`), "GitHub sync failed in 2 repositories" (dot `destructive`, clickable to the first failing project's Repositories settings), "Connecting…". Errors come from `project.syncStatus` ([GitHub sync](08-github-sync.md)).
  - Account row: 24 px avatar, display name, chevron; opens the account menu: name and short address (`0x12ab…9f3c`) with copy, Renown profile (`openProfile`), Preferences, Notifications, Sign out. Local-key users see "Local key" and "Sign in with Renown" instead ([identity](04-identity-and-access.md#local-key)).
  - Version: `ticket-landia 1.0.0` in `text-[11px] text-muted-foreground`.
- **Rail mode (3rem):** icons only, with tooltips; project rows become key tiles whose children open as a fly-out menu; the footer shows only the sync dot.
- **Settings mode:** on any settings route the nav is replaced by "← Back to <workspace or project>" and the settings sections (§5.9). Header and footer stay.

### 4.2 Header

48 px, `px-4`, hairline under it, left to right:

1. Sidebar trigger (`icon-sm` ghost), then a 16 px vertical separator.
2. Breadcrumb in `text-sm font-medium`, truncating from the start: `Project › View`, `Project › parent keys › TL-42`, `TL-42 › P1 Plan title`, `Project › Cycles › Cycle 12`, `Initiatives › Title`, `Settings › Members`.
3. At the end: the search button (`h-8`, outline, at most 20rem, `text-sm text-muted-foreground`, search icon, "Search or run a command…", kbd `⌘K` or `Ctrl K`); New ticket (`icon-sm` outline `+`, tooltip "New ticket · N"); theme menu (`icon-sm` ghost, sun, moon or monitor icon; radio items Light, Dark, System); avatar (24 px), which opens the same account menu as the sidebar footer.

The command palette (cmdk in a shadcn `CommandDialog`) and global shortcuts are mounted in `_app.tsx`; their behavior is in [06-views-and-navigation.md](06-views-and-navigation.md).

`?embed=1` (Connect's embedded mode, read with `useConnectChrome()`) hides the sidebar and header and shows only the page. `?embed=vetra-code` does the same for Vetra Code's right panel ([10-agent-api-and-vetra-code.md](10-agent-api-and-vetra-code.md)): only the ticket or plan page renders, the theme follows the `theme` parameter the host passes, and links to other ticket-landia pages stay in the panel.

### 4.3 Ticket side panel and full page

- **Side panel** (`?ticket=TL-42`): fixed to the end edge, full viewport height (over the header), 720 px, `bg-card`, `elevation-side-panel`, no border and no scrim. Sticky header with `bg-card/85` and `backdrop-blur-md`: identifier (`text-xs muted`), save note ("Saving…", "Saved"), actions bar, Expand (to the full page), Close. Content order: [05](05-tickets.md#ticket-detail-layout). Enters with the side-panel motion.
- **Full page** (`/$workspace/ticket/$ticketKey`): inside the shell; same content in a main column of at most 48rem. From 1280 px the properties move to a 340 px right sidebar (resizable 260–560 px, width per device); below that they show under the title as a row of pills, as in the panel.

### 4.4 Toasts and banners

- **Toasts:** `sonner`, bottom end, on `popover` with a `border` hairline and `elevation-overlay`, at most 3 visible. Used for copy confirmations, undo offers ("Ticket archived · Undo"), and refused operations (`denied`: "Only admins can edit statuses"; see [identity](04-identity-and-access.md#enforcement)).
- **Banners:** one row between the header and the page, full content width, `h-9`, `px-4`, `bg-muted`, `text-xs`, an icon in the severity color, the message, and at most one action at the end (ghost `sm`). No border. One banner shows at a time, in this priority: Switchboard unreachable ("Lists need a connection; open tickets still work offline"), Renown credential renewal failed ("Sign in again"), offline, changes that did not apply after sync ("3 changes didn't apply · Review"; see [architecture](02-architecture.md#concurrency)).
- **Inline banners** inside a ticket (description conflict with Reload / Keep mine, GitHub sync conflict, "reverted because your access changed") use the same style inside the content column, with `rounded-md`.

### 4.5 Loading screen and empty states

`_app.tsx` sets a `pendingComponent`: the shell with skeleton rows in the sidebar and an empty header. It is prerendered at build time in Node, so the shell must render without `window` and without drives. Empty states are centered in the page: a 32 px lucide icon in `muted-foreground`, a `text-sm font-medium` line, one `text-xs` line, and at most one button (the screen's main action, `primary`).

## 5. Screens

### 5.1 Ticket views (project board, My tickets, All tickets, saved views)

All ticket views share the view row (tabs left: "All" plus saved views and `+`; Filter and Display buttons right) and a filter pill row under it when filters are set. Layout switching (board, table, timeline, calendar), grouping and card properties are in [06-views-and-navigation.md](06-views-and-navigation.md).

**Board.** Columns on `kanban-column`, `rounded-md`, `p-2`, scrolling horizontally on the page background.

- Column header (`mb-2 ps-1`): status icon, status name (`text-sm font-medium`), count (`text-xs muted tabular-nums`). On hover or focus: select all, collapse, `+` (new ticket in this status). A collapsed column is 40 px with its name in vertical text. Later ([06](06-views-and-navigation.md#later)): a pinned column is sticky at the start, on `kanban-column-raised` with `elevation-pinned-column`.
- Card anatomy (`kanban-card`, `p-3`, `rounded-md`, no border, no shadow; hover changes the background in 120 ms):

```text
┌──────────────────────────────────────────┐
│ [gh] TL-40 › TL-42                [prio] │  source mark (GitHub tickets), key with ancestors, priority icon
│ Fix label sync when the repository is    │  title, text-sm leading-snug, 2-line clamp
│ archived                                 │
│ [3d] [Dec 4] [• bug] [P1 Ready] [PR #12] │  meta pills, min-height 22px, wrap
│ Updated 2h ago               (bot)(A)(B) │  text-[11px] muted at 70%; agent + assignee avatars, 20px, overlapping 6px
└──────────────────────────────────────────┘
```

- Meta pills: `h-5`, `px-1.5`, `rounded-sm`, `text-xs`, `bg-muted`, 10 px icon: time in status, start date, due date (`overdue` fill and `destructive-text` when past), labels, estimate, cycle, plan state, linked PR state. A provisional key (`TL-·k3f9`) is `muted-foreground` with a tooltip "Number pending". A GitHub sync conflict adds a 14 px alert icon in `destructive-text` after the key.
- Blocked tickets use `kanban-card-blocked`; selected ones `kanban-card-selected`. The drag preview adds a large soft shadow. The bulk action bar floats at the bottom center: `bg-popover`, `rounded-lg`, `elevation-overlay`, count plus actions.

**Table.** Sticky header row (`text-xs muted`, `bg-background`). Row 40 px with hover `accent`, selected `kanban-card-selected`, blocked `row-blocked`. Columns: selection checkbox (on hover or when selecting), priority, key (`text-xs muted tabular-nums`), status icon, title, labels, assignees, due date, estimate, updated. Group headers (32 px, sticky): status icon, name, count. A quick-add row ends each group.

**Timeline.** Label column on `background` with key and title per row; track with day hairlines at 50% `border`, weekends on `muted` at 40%, today as a 1 px `primary` line. Bars are `rounded-sm`, 24 px tall inside the 36 px row, filled with the status color mixed 25% into the page, title inside when the bar is at least 64 px wide.

**Calendar.** Month grid with hairline cells and a weekday header row (`text-xs muted`). Each cell: date number at the top (`text-xs`; today on a `primary` circle), ticket chips (`rounded-sm`, status dot, key, truncated title, `text-xs`, hover `accent`), then "+3 more". Unscheduled tickets list in a 256 px panel at the start.

### 5.2 New-ticket dialog

640 px dialog (`elevation-modal`, `rounded-lg`, `p-6`). Header: "New ticket", a project pill (picker), and an origin crumb when relevant ("Sub-ticket of TL-12"). Title input (`text-lg font-semibold`, no border). Description editor (`.tl-md`). Pill row (`mt-4`, wrap, `gap-2`): Status, Priority, Assignees, Labels, Cycle, Initiative, Estimate, Start, Due, Parent; unset pills are `ghost` with a muted label. Footer with a hairline above (`mt-4 pt-3`): Attach (ghost) at the start, "Create ticket" (`primary`) at the end. An Expand control makes it full screen. Dropping a file anywhere shows a full-dialog drop overlay. Fields and defaults: [05-tickets.md](05-tickets.md).

### 5.3 Ticket detail (panel, full page, inbox)

One content component in three containers. The order of the body and the property groups is in [05](05-tickets.md#ticket-detail-layout); this section gives only the look of each part.

- **Header:** panel header (§4.3) in the panel, breadcrumb in the page.
- **Title:** `text-lg font-semibold leading-snug`, auto-growing.
- **GitHub line** (linked tickets): mark, `owner/repo#123`, issue state pill, sync state in `text-xs muted`.
- **Notices:** inline banners (§4.4).
- **Description:** `.tl-md`.
- **Add bar:** ghost `sm` buttons.
- **Properties:** full page from 1280 px: rows of a `text-xs muted` label (96 px) and a ghost value control. Panel and narrow page: one wrapping row of pills.
- **Sections:** each a `text-sm font-medium` heading with a count and a `+`, no box. Plan rows show `P1`, title, Draft or Ready pill, open comment count and updated by; sub-tickets show a progress bar; link rows end with a state pill.
- **Status history:** a section like the others; bar segments and lanes in the status colors ([11](11-notifications-and-dashboards.md#status-history-on-a-ticket)).
- **Activity and comments:** compact activity lines (`text-xs muted`, actor and change); comments with 24 px avatar, author, time, body (`.tl-md`), reactions, one level of replies indented 32 px. Agents get a square avatar with a bot icon and "Vetra Code (for Alice)"; GitHub-synced comments show the GitHub mark; internal comments show an "Internal" pill with a lock icon. The composer sits at the end with an Internal toggle.

Actions bar (panel header and page header): `icon-xs` ghost buttons, then a `⋯` menu. Which actions appear, and in what order: [05](05-tickets.md#ticket-detail-layout), [08](08-github-sync.md).

### 5.4 Plan page

Full page inside the shell, two columns. Header row: breadcrumb `TL-42 › P1`, review pill (Draft on `secondary`; Ready with a check icon), revision `r7` (`text-xs muted`), updated by, and the actions listed in [07](07-plans.md#plan-page). Main column (at most 48rem): title (`text-lg font-semibold`) and body (`.tl-md` at `text-base`). Comment panel: 360 px by default on `rail`, no border; resizable to a minimum of 260 px, width per device; below 1024 px it stacks under the document. Its tabs (Open, Resolved, History), thread order and states are in [07](07-plans.md#plan-page). Look: tab counts in `text-xs muted`; thread cards without a box, 16 px apart; the quote or source excerpt in `text-xs muted-foreground` above the author line (`text-xs`); body `.tl-md`; the Outdated label as a `muted` pill. Highlighted anchors use `secondary` behind the quoted text. Behavior: [07-plans.md](07-plans.md).

### 5.5 Cycles

- **List** (`/$workspace/$projectKey/cycles`): page title, "New cycle" (`primary`), then groups Active, Upcoming, Completed, each a `text-xs muted` heading over table rows (40 px): Name, Dates, Length, Tickets, Progress (thin bar on `muted` plus percent).
- **Detail:** header with name (`text-xl font-semibold`), state badge, date range and length, days left, goal (`text-sm muted`), progress (`text-sm`, "62% · 18 of 29 tickets"), and an actions menu (Edit, Transfer N tickets, Finish, Start next, Delete). Tabs: Tickets (the view row and the cycle's tickets on the board or table) and Progress (burn-up chart, scope numbers, by-assignee rows). Behavior: [09-planning.md](09-planning.md#cycle-detail).

### 5.6 Initiatives

- **List:** status tabs with counts (All, Proposed, Planned, Active, Completed), "New initiative" (`primary`), table rows: Name, Priority, Owner, Target date, Projects (key tiles), Progress, Health badge (On track, At risk, Off track, or "No health" when health is null; dot plus text, no fill). Health is computed ([09-planning.md](09-planning.md)), not entered.
- **Detail:** header pills (status, priority, owner, start and target dates, health), then tabs Overview (description and the update feed with a composer), Progress (charts), Tickets (the work view across its projects). Behavior: [09-planning.md](09-planning.md).

### 5.7 Inbox

Split view. List pane (at most 384 px, on `rail`, no border): toolbar with unread count, type filter, show read and snoozed toggles, and a bulk `⋯` menu; rows with key and title (`text-sm`), the event line (`text-xs muted` with an icon: "Alice assigned you", "Vetra Code marked P1 Ready"), elapsed time at the end, and an 8 px `primary` unread dot; read rows use `muted-foreground` for the title; hover swaps the time for actions (mark read, snooze, delete). Detail pane: the ticket detail content (§5.3), or a plan summary with a link to the plan page. Below 768 px it shows the list or the detail, not both. Behavior: [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

### 5.8 Dashboards

Edge to edge inside the shell (`px-6 py-4`, no centered measure). Top row: dashboard tabs, "New dashboard", and "Edit layout", which swaps to Add widget, Save (`primary`), Discard. Widgets sit on the 12-column grid and are borderless sections: a quiet header (title `text-sm font-medium`, its own controls) with a hairline under it, then the body. Full-width widgets (stat strip, pulse) break the two-column rhythm. In edit mode, a widget shows a resize handle and a drag cursor on its header; the placeholder is `muted` with a dashed `border`. Widget types and data: [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

### 5.9 Settings

Every settings page uses one layout:

- Content centered, at most 48rem wide, `px-8 py-10`.
- Page header: title (`text-2xl font-semibold tracking-tight`), one-line description (`text-sm muted`), and the autosave state at the end ("Saving…", "Saved", or an error with Retry). Controls never freeze while saving.
- Groups stacked with 40 px between them and a hairline rule; each group has a `text-sm font-medium` heading and an optional `text-xs muted` line. No box around a group, no card per row.
- Rows (`py-4`, 32 px gap): name (`text-sm`) and explanation (`text-xs muted`) at the start, the control in a fixed 11rem column at the end so controls line up. Below 640 px the control drops under the text.
- List pages (members, statuses, labels, repositories, agents, projects) show rows with hover `accent` and row actions on hover; the header holds the page's one `primary` action.
- Dangerous actions (delete workspace, archive project) sit in a last group with a `destructive` outline button and a confirmation dialog.

| Scope | Sections (sidebar order) | Contents |
|---|---|---|
| Workspace | General | Name, slug, icon and color, default project, auto-watch default; Delete workspace |
| | Members | Member rows: avatar, name, address, GitHub login, role select, project access; Add member by address or ENS |
| | Invites & roles | Invite links: role, projects, expiry, created by, revoke; Create invite (shared workspaces only); a short table of what each role can do |
| | Agents | Authorized agents: label, on behalf of, created, last used, Revoke; Authorize agent opens a dialog with the pairing code |
| | GitHub | Connections: account, kind, owner, Remove; Connect GitHub opens a dialog that shows the device-flow code and a Copy and open button |
| | Projects | All projects the viewer can read, including archived and restricted ones: key tile, name, restricted and archived pills. Owners and admins see every restricted project, because they are in every project roster; members see only those whose roster includes them. New project opens the create-project dialog: name, key, and a Restricted switch. This dialog is the only place restriction is chosen; it can't change afterwards ([04](04-identity-and-access.md#project-restriction)). |
| | Import | Admins. Vetra Code import: a bundle file or, in the local shape, a Vetra Code state directory; progress and the verification report. Behavior: [10](10-agent-api-and-vetra-code.md#migration-from-vetra-code) |
| Account | Preferences | The signed-in user's own settings: ticket open mode (panel or full page), theme |
| | Notifications | Auto-watch (Workspace default, Always, Never), desktop notifications switch (this device) and per-type toggles. Behavior: [11](11-notifications-and-dashboards.md#notifications) |
| Project | General | Name, key (editable until the first ticket is numbered, then read-only), description, icon and color, lead; Access: whether the project is restricted, as text with no control (fixed at creation), and for a restricted project its roster, which always includes owners and admins; Archive project |
| | Statuses | Grouped by category; rows: drag handle, status icon in its color, name, default radio, close reason (canceled only), collapsed by default; Add status per category |
| | Labels | Groups with color; rows: color dot, name, description, ticket count |
| | Repositories | Bound repositories: `owner/name`, sync mode, intake status, default publish target, last synced, error in `destructive-text`; Add repository |
| | Automation | Agent started, PR opened and PR merged target statuses: status pickers, each with an Off option (null = off; defaults In Progress, In Review, Done, [03](03-domain-model.md#project-ticket-landiaproject)); auto-archive days; parent and sub-ticket rules |
| | Features | Toggles: cycles, initiatives, estimates, sub-tickets |

Behavior: [04-identity-and-access.md](04-identity-and-access.md), [05-tickets.md](05-tickets.md), [08-github-sync.md](08-github-sync.md), [09-planning.md](09-planning.md), [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md).

### 5.10 Onboarding and invite

Full pages without the shell, centered at most 28rem: product name, then tiles (`elevation-tile`, `rounded-xl`) for Sign in with Renown, Continue with a local key (desktop only), Create workspace (name, slug with live availability), and Join with an invite link. The invite page shows the workspace tile, role, inviter, and Accept (`primary`) after sign-in.

## 6. Route map

TanStack file routes under `hosts/connect/routes/`. Files in `_app/` render inside our shell; files outside it are full pages. URLs drop the `_app` segment.

| URL | File | Screen |
|---|---|---|
| `/` | `_app/index.tsx` (override) | Redirect to the last workspace, else `/onboarding`. Must not redirect during the build-time prerender; it renders the pending shell until drives arrive. |
| `/onboarding` | `onboarding.tsx` | Sign in, create or join a workspace |
| `/invite/$token` | `invite/$token.tsx` | Accept an invite |
| `/d/$driveSlug`, `/d/$driveSlug/$nodeSlug` | `_app/d/$driveSlug.tsx`, `_app/d/$driveSlug/{-$nodeSlug}.tsx` (overrides, spreading Connect's `options`) | Redirect: a workspace drive to `/$workspace`, a restricted project drive to `/$workspace/$projectKey`, a ticket or plan node to its page; anything else is not found |
| `/settings`, `/settings/*` | `_app/settings.tsx` (override, `beforeLoad` redirect) | Redirect to `/$workspace/settings/general` of the last workspace, else `/`. Connect's Appearance and Packages tabs stay available in the `dev` host. |
| unknown paths | `_app/$.tsx` (override) | Not found, inside the shell |
| `/$workspace` | `_app/$workspace.tsx` (layout), `_app/$workspace/index.tsx` | Layout resolves the slug (waits for drives, else `notFound()`), validates `?ticket=` and renders the side panel. Index redirects to the last project board, else My tickets |
| `/$workspace/my` | `_app/$workspace/my.tsx` | My tickets |
| `/$workspace/all` | `_app/$workspace/all/index.tsx` | All tickets |
| `/$workspace/all/view/$viewId` | `_app/$workspace/all/view/$viewId.tsx` | Saved workspace-scoped view |
| `/$workspace/inbox` | `_app/$workspace/inbox.tsx` | Inbox |
| `/$workspace/dashboards` | `_app/$workspace/dashboards/index.tsx` | Redirect to the last or first dashboard; empty state |
| `/$workspace/dashboards/$dashboardId` | `_app/$workspace/dashboards/$dashboardId.tsx` | Dashboard |
| `/$workspace/initiatives` | `_app/$workspace/initiatives/index.tsx` | Initiative list (`?status=`) |
| `/$workspace/initiatives/$initiativeId` | `_app/$workspace/initiatives/$initiativeId.tsx` | Initiative detail (`?tab=`) |
| `/$workspace/ticket/$ticketKey` | `_app/$workspace/ticket/$ticketKey/index.tsx` | Full-page ticket |
| `/$workspace/ticket/$ticketKey/plans/$planNumber` | `_app/$workspace/ticket/$ticketKey/plans/$planNumber.tsx` | Plan page |
| `/$workspace/settings/<section>` | `_app/$workspace/settings.tsx` (layout), `settings/index.tsx` (redirect to `general`), `settings/{general,members,invites,agents,github,projects,import,preferences,notifications}.tsx` | Workspace settings, plus the Account pages (Preferences, Notifications), which store per-user `user_preferences` on the workspace's Switchboard |
| `/$workspace/$projectKey` | `_app/$workspace/$projectKey.tsx` (layout: resolves the key, else `notFound()`), `$projectKey/index.tsx` | Project board ("All" tab) |
| `/$workspace/$projectKey/view/$viewId` | `_app/$workspace/$projectKey/view/$viewId.tsx` | Saved project view |
| `/$workspace/$projectKey/cycles` | `_app/$workspace/$projectKey/cycles/index.tsx` | Cycle list |
| `/$workspace/$projectKey/cycles/$cycleId` | `_app/$workspace/$projectKey/cycles/$cycleId.tsx` | Cycle detail |
| `/$workspace/$projectKey/settings/<section>` | `_app/$workspace/$projectKey/settings.tsx` (layout), `settings/index.tsx`, `settings/{general,statuses,labels,repositories,automation,features}.tsx` | Project settings |

Parameters:

- `$ticketKey` is canonical `KEY-n` (`TL-42`). The route also accepts a document id (provisional tickets), a moved ticket's old key and a legacy `T-n` key, and replaces the URL with the canonical key once resolved. `$planNumber` is the plan number (`1`); `P1` redirects to `1`.
- `?ticket=<key>` opens the side panel on any workspace screen.
- `?newTicket=1` opens the new-ticket dialog on any workspace screen, with optional `project` (key), `title`, `description` and `thread` ([05](05-tickets.md#prefill)).
- View filters, layout and display are not URL parameters in v1 ([06](06-views-and-navigation.md#later)); a saved view's URL carries only its id.
- Connect's global parameters (`theme`, `embed`, `driveUrl`, `FEATURE_*`) pass through.

### 6.1 Reserved names

TanStack ranks static segments above params and matches case-insensitively, so some names cannot be used:

- **Workspace slugs** (pattern `^[a-z][a-z0-9-]{1,39}$`) may not be: `d`, `settings`, `invite`, `onboarding`, `w`, `api`, `graphql`, `mcp`, `assets`, `static`, `fonts`, `icons`, `health`, `login`, `logout`, `new`, `admin`. This spec owns the list.
- **Project keys** may not be the second-level static segments that fit the key pattern: `MY`, `ALL`, `INBOX`, `TICKET`, `SETTINGS`, `DASHBOARDS`.

### 6.2 Spike before committing to root-level `$workspace`

The research inferred, but did not test, that `_app/$workspace` at the root coexists with Connect's routes. A one-hour spike in M0 checks, with stub routes:

1. `/d/<slug>`, `/settings` and `/settings/packages` still reach Connect's routes or our overrides.
2. `/nope` reaches `$workspace`, whose `notFound()` renders our not-found page in the shell; a deep unknown path reaches `_app/$.tsx`.
3. `ph run connect build` passes (only identical URL strings fail it) and the prerendered loading screen at `/` still renders.
4. A cold deep link to `/acme/TL` waits for drives (`context.arrivals.isPending()`) instead of showing not found.
5. Static-segment matching is case-insensitive (`/acme/MY` hits `my`), confirming the reserved keys.
6. Whether the package's routes are offered to other Connects (`connectRoutes` in the manifest) and can be turned off; offered, a root-level `$workspace` would catch single-segment paths in the `dev` host and any stock Connect.

If check 1 or 2 fails, every workspace route moves under `_app/w/$workspace/` (URLs gain a `/w` prefix) and the reserved slug list is dropped. Nothing else in this map changes. Record the result in [13-open-questions.md](13-open-questions.md).

## 7. Accessibility and responsiveness

- **Focus:** every interactive element shows `ring-[3px] ring-ring/50` on `:focus-visible`, never removed without a replacement. The ring meets Lc ≥ 30 on every surface in both themes. Opening the side panel moves focus to its title; Escape closes it and returns focus to the card or row that opened it. The side panel is `role="dialog"` with `aria-modal="false"`; dialogs trap focus.
- **Keyboard:** all actions are reachable without a mouse, including card moves through the context menu. `Mod+B` toggles the sidebar; the rest of the shortcut set is in [06-views-and-navigation.md](06-views-and-navigation.md). Shortcuts never fire while typing in an input or editor.
- **Semantics:** the sidebar is a `nav`, the header a `banner`, the page `main`. Icon-only buttons have an `aria-label` and a tooltip. Status, priority and health are never shown by color alone: each has an icon shape or text.
- **Contrast:** token pairs meet the APCA targets in §1 in both themes; any new token pair is added to the contrast test (criterion 3).
- **Reduced motion:** animations use `motion-safe:`; under `prefers-reduced-motion` the panel, sheets and dialogs appear without sliding or zooming, and the agent "working" indicator does not pulse.
- **Widths:** v1 targets 1024 px and wider. From 768 to 1023 px the sidebar starts collapsed to the rail and the full-page ticket keeps properties under the title. Below 768 px the sidebar becomes an 18rem sheet (`elevation-side-panel`), the side panel and dialogs take the full width, the inbox shows one pane, and board drag and drop is off below 640 px. A real mobile layout is Later.

## 8. Acceptance criteria

1. **Visual parity.** At 1440×900, in light and dark, screenshots of the board (3 columns, 6 cards), the ticket side panel and the workspace General settings page sit next to It's a Plan's work items board, issue panel and project General settings. A reviewer confirms in devtools: header 48 px; sidebar 256 px on `--sidebar`; column 348 px on `--kanban-column`; card padding 12 px, radius 8 px, no border; panel 720 px on `--card` with the side-panel shadow; settings measure 768 px with an 11rem control column. Differences are limited to content and the brand.
2. **Token coverage.** A test parses `style.css` and `hosts/connect/style.css` and fails if any token in §3.1, §3.2 or §3.4 lacks a `:root` value, lacks a `:root.dark` value where its dark value differs, or does not match the table; or if any `ui/` file uses a Tailwind palette color class.
3. **Contrast.** A test computes APCA Lc for: `foreground` and `muted-foreground` on `background`, `card`, `popover`, `sidebar`, `kanban-card`; `primary-foreground` on `primary`; `destructive-text` on `background`, `card`, `kanban-card`, `overdue`; `warning` on `background`; `ring` on `background` and `card`. It fails below the §1 targets.
4. **One build.** The built page has one `utilities` layer, and CI fails on an import of a compiled stylesheet.
5. **Dark mode.** Switching the theme menu changes every surface, including Connect's login modal, a core confirmation, the auth gate and the 404; nothing keeps a light background. System follows the OS. The choice survives a reload and applies to other open tabs.
6. **Font.** The string `Il1 0O` renders with the open `l` (cv05), the flat-topped `1` (cv08) and a slashed zero.
7. **No Connect chrome.** The `connect` host shows no generic sidebar, home cards or drive views; `/d/<workspace drive>` lands on `/$workspace`; `/settings` redirects.
8. **Keyboard and motion.** Every control in the shell, board, panel and settings is reachable by Tab with a visible ring in both themes; with reduced motion on, nothing slides or zooms.
9. **Narrow width.** At 800 px the sidebar is a rail; at 700 px it is a sheet; no page scrolls horizontally except the board and timeline tracks.
10. **Loading screen.** The prerendered `index.html` shows the shell skeleton in our theme with no flash of Connect's default colors.

## 9. Later

- The six extra palettes (GitHub, Nord, Catppuccin, One, Tomorrow, Nightfox) and a custom palette built from accent, background and contrast.
- Right-to-left layout and localization.
- Mobile layout (bottom navigation, one-column board, touch drag).
- WIP-limit column tints (`kanban-column-wip-destructive`, `kanban-column-wip-warning`), with WIP limits.
- Pinned board columns ([06](06-views-and-navigation.md#later)); their tokens are defined now.
- Workspace export and import (moving a local workspace to a hosted Switchboard).
- Docs rail and notes canvas looks, with those features.
- Rebindable shortcuts and an onboarding tour.
