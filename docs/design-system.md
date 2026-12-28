# Design System

Two visual styles guide the project's aesthetic vocabulary. Both are described below with colors remapped to the canonical brand palette.

---

## Style 1: Brand Slider (Warm Minimalist / Data-Visualization)

A brand positioning diagram built around high whitespace, a glowing data path, and weighted node hierarchy. The palette leans organic and understated so that the luminous connecting line commands full attention.

### Color Mapping

| Role                           | Brand Token | Hex       |
| ------------------------------ | ----------- | --------- |
| Canvas Background              | Off-White   | `#F6F0E6` |
| Glow Primary (connecting path) | Aquamarine  | `#9BF0E1` |
| Highlight Node                 | Tangerine   | `#FF4632` |
| Typography & Nodes             | Black       | `#191414` |
| UI Accents / pill containers   | Warm Gray   | `#C3C3B6` |

### Typography & Layout

- **Font:** Modern Sans-Serif (Inter, Aeonik, or Graphik).
- **Transform:** All-caps labels — conveys authority and structure.
- **Weight:** Medium / Semi-bold for small-size legibility.
- **Alignment:** Left/right-justified labels flanking a centered horizontal axis per slider row.

### Visual Language

- **Liquid Path:** A blurred, semi-transparent Aquamarine stroke (`opacity: 40–60%`, `blur: 30–50px`) connects primary nodes. Mimics bioluminescent glow against the Off-White field.
- **Node Hierarchy:** Varying circle diameters encode weight or multiple data points, implying depth and priority without 3D.
- **Glassmorphism Lite:** Pill-shaped toggle buttons (e.g. "Classic / Futuristic") use Warm Gray backgrounds with `border-radius: 20px` and subtle backdrop shifts.
- **Texture:** A faint grain or paper texture over the Off-White background prevents a "flat digital" appearance.

### Brand Positioning Encoded

| Dimension   | Positioning                            |
| ----------- | -------------------------------------- |
| Temperament | Lean towards Optimistic                |
| Era         | Strongly Futuristic (highlighted node) |
| Persona     | Strongly Supportive                    |
| Reliability | Strongly Trustworthy                   |
| Origin      | Balanced, slightly Human-Focused       |

---

## Style 2: Geometric Constructivist (Scandi-Tech / Blueprint)

An architectural diagram meets Bauhaus-inspired composition. Strict grid geometry, monospace type, and a muted retro palette create an "engineer's notebook" feel.

### Color Mapping

| Role                      | Brand Token  | Hex       |
| ------------------------- | ------------ | --------- |
| Canvas Background         | Warm Gray    | `#C3C3B6` |
| Primary accent            | Tangerine    | `#FF4632` |
| Secondary accent          | Pale Mint    | `#B8E9D0` |
| Tertiary accent           | Vibrant Pink | `#FE86B1` |
| Quaternary accent         | Sky Blue     | `#A3D8F4` |
| Highlight / energy        | Citric       | `#CDF564` |
| Primary node & connectors | Black        | `#191414` |

### Typography & Grid

- **Font:** Monospace (Roboto Mono, IBM Plex Mono, or Courier).
- **Character:** Small floating numbers add a "process" / "blueprint" quality.
- **Layout:** Strict 8×8 grid. Elements snap to intersections or cell centers — mathematical precision is the point.

### Visual Language

- **Connective Tissue:** Thin `1–2px` Black paths using Manhattan geometry (90° and 45° angles only). Evokes circuit boards or logical flowcharts.
- **Nodes:** Borderless, shadow-free circles. Overlapping creates depth without 3D.
- **Grid:** Hairline grid in a lighter tint of Warm Gray provides structural skeleton without competing with content.
- **Approach:** "Constrained randomness" — place nodes organically, but snap every connector to 45° or 90°.

### Style Attributes

| Element     | Direction                       |
| ----------- | ------------------------------- |
| Aesthetic   | Functionalist / Information Art |
| Composition | Asymmetrical but balanced       |
| Line Work   | Precision-weighted, non-tapered |
| Depth       | Flat (2D) with layering         |

---

## Shared Principles

- Whitespace is structural, not decorative. Both styles treat empty space as an active layout element.
- Color signals intent: Tangerine for urgency/highlight, Aquamarine/Citric for energy/accent, neutrals for everything structural.
- Typography is restrained — one family per style, tight weight range, no decorative variation.
- All brand colors are sourced from [`docs/brand-palette.md`](brand-palette.md). Do not introduce off-palette colors without updating that file first.

---

## Workspace (the app's own style — binding, owner reference board 2026-11-13)

Copied from the owner's reference board, not invented. Classes live in
`src/routes/layout.css` (`@layer components`).

**The app never wears the company's brand (owner, 2026-12-22).** A brand style (Brand › Style) is for
what the company sends out: material, posts, emails, its website. The app's own pages, sign-in, icons and
splash screen always look like eigenEnterprise; nothing in the shell reads the brand style.

**Frame.** The app sits in a black frame (the board's gutters): sidebar and top bar on
ink (`.ink-scope` re-scopes the tokens), the page is a light `#f2f2f2` panel with 12px
corners, 8px inset. White cards on the light page.

**Dark (2026-12-07).** Calm on the eyes: neutral greys in small steps (frame `#101010`, page
`#161616`, card `#1d1d1d`, raised `#242424`, hover `#2a2a2a`), off-white text `#e4e4e2`, no pure
black or white, no elevation shadows. `.dark` also quiets the accents (`--tone-*`, `--kind-*`,
solid `bg-red-600`-style status fills). Text in a status colour takes `--destructive`,
`--warning` or `--success`. Only paper stays light: PDF, Word and slide pages, mail and HTML
previews. Held by `src/routes/layout.contrast.spec.ts` ("calm dark").

**Palette (sampled).** Grounds: light `#f2f2f2`, white, stone `#d6d5cb`, charcoal
`#3b3b3b`, ink `#000`, widget grey `#767676`. One accent: coral `#f2541f`, used as a
radial heat in cream (`--gradient-heat`), as the clock face's rim (`--gradient-ring`),
as the solid coral card (`--gradient-coral`) and as the taupe-into-coral transcript card
(`--gradient-ember`, deepened for AA). Slate dusk (`--gradient-dusk`): 9 stops from
`#dcdcdc` through navy `#3f4f66` to `#131217`. Taupe `#8a6457` for chips on coral.

**Shapes — which is round and which is square.**
| Element | Shape |
| --- | --- |
| Stage (a surface holding one widget: dashboard tiles, module cards) | near-square, 12px (`.stage`) |
| Card (white card, coral card, page cards, inputs, selects, textareas) | near-square, 10–12px |
| Widget (black / grey / white floating object, dialogs) | squircle 28px (`.squircle`, continuous corners where `corner-shape` is supported) |
| Capsule (heat capsule, black oval, banners) | stadium (fully round) |
| Control (buttons, nav items, tabs, chips, badges, the ask field, small +/− controls) | pill |
| Avatar, icon button, company badge | circle |
| App icon inside a stage | 12px on 40px |

**Type.** Inter for the UI (titles medium, −0.02em); Geist Mono for display moments
(the greeting "Hey, …", big numbers, transcripts, times). No serif.

**Motion — modals (2026-12-19).** Every Dialog and AlertDialog opens with focus-blur: the
page behind defocuses under a light veil (no dark scrim), the panel condenses out of the
blur and its sections follow in a short stagger; closing is quicker and refocuses the page
while the panel dissolves. Spec and timings: [`docs/design/focus-blur-motion.md`](design/focus-blur-motion.md).

**Details.** A floating label pill at the top of a stage (`.stage-tag`); labels with a
1px hairline on their left (`.hairline`); white tick marks on the black widget's edges;
the dot-matrix display (coral when something waits); grey pill controls with a white
glyph (`.ctrl`); transcripts fade out at the edge (`.fade-end`). Coral appears only where
something needs attention — never as a part's colour.

**The website's accents (2026-11-16).** Taken from `../eigenEnterprise-website/src/app.css`
in small doses, on top of the board — the stages stay neutral:
| Accent | Where |
| --- | --- |
| Part colours (`.mark-*`, `markOf()` in `src/lib/shell/module-tone.ts`): Website blue, Email ice, Messages ink, Calls/Calendar green, Memory violet gradient, Drive grey, Brand yellow, Members/Contacts peach gradient | only on a part's **mark** — its icon square on module cards and next to an area's title (`PageHeader part=`). Never a whole stage. |
| Yellow `#ffc800` | the assistant: the spark on the top bar's ask pill, suggestion pills on hover, text selection |
| Blue orb (`.orb`) | the assistant's face on the dashboard's Ask stage |
| Ice `#dcedf3` (`.stage-ice`) | the dashboard's Ask stage |
| Night (`.frame-night`, `--gradient-night`) | the dark app frame: near-black `#101010` with a soft royal-blue light top right, behind Make a wish; sidebar and top bar sit on it |
| Warm pillar (`.stage-glow`, `--gradient-glow`) | the dashboard's Apps stage, behind the heat capsule |
| Green `#2ee86a` (`.chip-live`) | the "live" dot: at least one app healthy |
| Grain (`.grain`) | on gradient stages (dusk, glow) |

One mark per card or header; no part colour in the nav or the "Go to" pills. Every new
surface is held to AA in `src/routes/layout.contrast.spec.ts` (against every gradient stop).

## Tiles (paper & cobalt widget board — 2026-12-20)

Extracted from a reference video (godly.design post 620): a board of small, self-contained
readings (weather, now playing, focus timer, steps, batteries, calendar, focus mode). Classes
live in `src/lib/styles/tiles.css` (imported by `layout.css`), tokens are `--tiles-*` and follow
light and Ocean dark. AA held by `src/lib/styles/tiles.contrast.spec.ts`. Use it wherever a page
shows several readings side by side: dashboard sections, module overviews, a call's side panel.

**Palette (sampled).** Ground: the page's own `--background` (owner 2026-12-22: one ground under every page; was stone `#e7e5e1`), tile paper `#f8f6f4`, track `#eae7e4`, ink
`#141316`, secondary `#6b6865` (the video's `#85827f`, darkened for AA). One accent: cobalt
`#2b33ff` — the label dots, the current bar, the next event's rule, the dial's lit ticks, the
pill, the switch. Night tile `#131217` with cobalt light top right. Peach `#ffb489` and sleeve
paper `#e7e0d2` for artwork only.

**Type.** Readings are Inter Light (300), oversized and tight (−0.045em, tabular); the date is
the one giant numeral (`.tile-figure-xl`). Labels 13px secondary. Times, axes and durations are
Geist Mono (`.tile-mono`).

| Class | What |
| --- | --- |
| `.tiles` (`.tiles-bare`) | the board: page ground, 1–4 columns by its own width |
| `.tile`, `.tile-wide`, `.tile-tall`, `.tile-night` | a tile (24px, squircle where supported, white top edge + soft shadow); 2 columns; 2 rows; the dark one |
| `.tile-head`, `.tile-label`, `.tile-meta` | "• Lisbon ……… H 26° · L 17°" |
| `.tile-figure`, `.tile-figure-xl`, `.tile-title`, `.tile-sub`, `.tile-mono` | type steps |
| `.tile-pill`, `.tile-well` (`-round`), `.tile-eq` | cobalt mono pill; icon square; the breathing "now playing" bars |
| `.tile-meter` (`-live`) | 8px meter to `--value`; live = cobalt with a moving sheen |
| `.tile-bars` + `.tile-bar[data-current]`, `.tile-axis` | week bars to `--value` |
| `.tile-dial` | 60-tick ring, cobalt to `--value`; reading inside |
| `.tile-arc` (`-rest`, `-done`, `-dot`) | the day arc in SVG, drawn to `--value` |
| `.tile-event[data-next]`, `.tile-split` | agenda row (time · rule · title); date │ agenda halves |
| `.tile-art`, `.tile-play`, `.tile-scrub` | artwork square, ink play button, scrubber to `--value` |
| `.tile-enter` + `--i` | staggered rise-in (70 ms apart); off under reduced motion |

Inside `.tiles` the shadcn Switch is board-sized and cobalt when on. Numbers count up on first
show (a Svelte `Tween`, not CSS). Cobalt is the board's only accent — the Workspace's coral and
the part colours do not appear on a Tiles board.

## The kit (owner 2026-12-21 — binding, read this first)

**shadcn for everything, one central style.** Every control, chip, heading, line of text, icon and avatar is a
kit component (shadcn-svelte, `src/lib/components/ui/`, exported to modules by the SDK UI kit) at one of the
kit's sizes. Nothing is hand-sized, hand-padded or nudged; a different look is a `size` or `variant`, never a
class. Sizes live in one place: the tokens on `:root` in `src/routes/layout.css`. `node
contracts/sdk/kit-rules/cli.ts <dir>` (a module repo: `npm run check:kit`) lists every break of these rules;
the gate requires zero.

### The kit comes from the kernel (owner 2026-12-22)

The design of every module page is the running core's. The core build compiles the kit once
(`scripts/module-build/ui-kit.mjs` → `modules-dist/_ui-kit/`) and a module's bundle carries none of it: it
reads the kernel's. So a change to a kit component, a size or a colour ships with the core release and is on
every module at once. **Never release a module to give it a kit change.**

A module that has to look different, least first:

1. **Its own token values**: `release.json` `"design": { "tokens": { "--button-radius": "4px" }, "dark": { … } }`.
   `tokens` hold in both modes, `dark` over them in dark mode. They reach the module's own pages, embeds and
   the dialogs and menus those open, never the shell or another module. Any token of `src/routes/layout.css`
   (and `tiles.css`, `ai-edge.css`); one the core does not define fails the module's build.
2. **Its own component** instead of the kit's, in its own source. It then misses later kit changes, so only
   for what the kit cannot do.

What the kit must keep: an export or a prop a released module uses. The loader refuses a module whose exports are
gone, and `modules-lock.mjs distribute` stops the release before that. Props are not checked: add, don't rename.
A new `svelte` version refuses every bundle compiled with the old one until it is listed in
`UI_KIT_SVELTE_COMPATIBLE` (`contracts/official-module.ts`), after the modules were seen working on it.

### Sizes (the tokens)

| Token | Value | Used by |
|---|---|---|
| `--control-h` | 32px | Button `default`/`icon`, Input, Select, the PillTabs track, every top-bar and toolbar control |
| `--control-h-xs` | 24px | Button `xs`/`icon-xs` (only in a tight row: list row, next to a chip, dense toolbar), Badge, PillTabs items |
| `--icon` / `--icon-xs` / `--icon-lg` | 16 / 12 / 20px | icons: kit parts size their own; a standalone icon is `size-4`, `size-3` (inside xs) or `size-5` (marks only) |
| `--shell-bar-h` | 56px | the top bar and the sidebar's company row (one centre line) |
| `--shell-gutter` | 24px | every inset: page content from the pane edge, the top bar's sides (on phones 8px, the pane's own edges), the sidebar's first row below the bar |
| `--title-row-h` | 80px | the page's title row (PageTitle) |

### Which component

| You need | Use | Sizes / variants |
|---|---|---|
| an action | `Button` | `default` 32 · `xs` 24 · `icon` 32 · `icon-xs` 24; variant `default` (ink), `outline`, `secondary`, `ghost`, `destructive`, `accent` (the one coloured button), `link` (text); on the always-dark call stage `inverse` (toggles: `aria-pressed` turns it white) and `danger` (solid red: hang up / leave) |
| a chip, tag, count, status | `Badge` | one height (24); variant `outline`, `secondary`, `muted`, `default`, `destructive`; `tone` = a coloured label (pipeline stage, option: `--badge-tone`); `dot="on|wait|off|bad"` for status. `StatusPill` = Badge outline + dot |
| a switch between views | `PillTabs` | one size: 32 track, 24 items; links (`href`), buttons (`onselect`) or form submits (`name`); `role` nav · group · tablist · radiogroup (arrow keys); items may carry a `count` (+ `countTone`) and be `disabled`; `fill` for full width |
| a page title | `PageHeader` / `PageTitle` | renders `Heading level=1` in the 80px row |
| a section title | `SectionHeader` | renders `Heading level=2` |
| a card / panel / dialog / group title | `Heading level={3}` | (`as` changes only the tag) |
| any other words | `Text` | `size` body 14 · small 12 · mono 12; `tone` muted/destructive/success; `as="p"` for paragraphs, `span` (default) for a line in a row |
| a person | `UserAvatar` (on `Avatar`) | `sm` 24 · `default` 32 · `lg` 48 · `xl` 96; `round` for a circle; `presence` adds the dot |
| a row in a list (clickable or not) | `Item` (`Item.Root`, `Media`, `Content`, `Title`, `Description`, `Actions`) | variant `default`/`outline`/`muted`; `href` makes it a link row, the `child` snippet wraps your own `<button>`; a toggle chip with a picture is an outline Item, `rounded-full` |
| a menu entry | `DropdownMenu` / `Command` items | — |
| nothing here yet | `Empty` | icon, title, description, action |
| a key hint | `Kbd` | — |
| loading | `Spinner` / `Skeleton` | — |
| a form field | `Field` + `Input`/`NativeSelect`/`Select`/`Textarea`/`Switch`/`Checkbox`/`RadioGroup` | never a raw `<input>`, `<select>` or `<textarea>` (kit rule `hand-built-field`); `NativeSelect` for a plain list of words, `Select` when an option has an icon or description; an editing canvas's cell or caret field carries `data-canvas-field` |
| a drop-down | `NativeSelect` | a real `<select>` (name, value, `onchange`, `required`) that opens the app's own glass menu, never the browser's; `size="xs"` only in a tight row |
| a date (and time) | `Input type="date"` / `type="datetime-local"` | shadcn's date picker: Popover + `Calendar`, with the yellow AI box on top to describe the date in words (`dates.parse`; signed-in app only). Same value, name, `min`/`max` and events as the browser's input; an inline editor saves in `onpick`. A time alone is typed |
| a big figure (stat tile, amount) | `Text size="display"` / `type-display` | 28px, never words |
| a person chip | `Badge` with a `UserAvatar size="sm"` first | the badge tightens its inset itself |

The type scale (`Heading`/`Text`, or the `type-*` utilities inside a kit part): **display** 28px medium (a big figure — a stat tile's number, an amount — never words) · **title** 22px medium ·
**section** 15px medium · **label** 14px medium · **body** 14px · **small** 12px · **mono** 12px. No
`text-[…px]`, `text-base/lg/xl…`, `leading-*` or `tracking-*` nudges outside the kit.

**The field look** (owner 2026-12-22, `ui/field-surface.ts`): every field is a card fill with the buttons' light and
corners and a soft hairline (`--field-shadow`, tokens in `layout.css`) — no dark outline, none hand-drawn. The hairline
is lighter than the 3:1 of WCAG 1.4.11 on purpose; a person whose system asks for more contrast
(`prefers-contrast: more`) gets the 3:1 `--input` line. Menus, pickers and popovers sit at `z-[70]`, over dialogs (60).

### Alignment: flexbox, always

- Every row — a control, a chip, a heading with an icon, a list row, a toolbar, a header — is
  `flex items-center` with `justify-start` (default) or `justify-between`, spaced by `gap-*`. Icons,
  words, badges and buttons in one row share its centre line; nothing is moved by a pixel with margins,
  `top-px`, `translate-y`, `leading-none` or line-height tricks.
- Centring a thing in a box is `flex items-center justify-center`, never `inline-grid` / `place-items-*` /
  `inline-block`.
- Running text (a paragraph that wraps, with links or bold inside) stays a block (`Text as="p"`) — the
  one place that is not flex.
- Columns are `flex flex-col gap-*` (or `grid` for real 2-D grids of cards); spacing between blocks is
  `gap` on the parent, not margins on children.

### The shell grid

One gutter (24px) and one bar height (56px) line the whole screen up:

- **Vertical:** the sidebar's company row and the top bar are one 56px band (one centre line). The page's
  title row starts at the pane's top; its mark sits 24px down, and the sidebar's first nav row starts on
  that same line (the nav's top padding is the gutter).
- **Horizontal:** the top bar's first control (Menu) starts where the page's mark and content start —
  24px in from the pane's left edge — and its last control ends where the page's actions end. In the
  sidebar every row starts with the same 32px icon slot: the company's mark fills it, a nav icon is
  centred in it, and every label starts at the same x.
- Every page uses `PageFrame` + `PageHeader` (or `PageTitle` in a second sidebar), so the title, its
  actions and the tabs are in the same place on every page.
- Canvas items drawn at a computed position (calendar event blocks, markers: `absolute` + an inline position
  style) are not controls in the flow; they keep their own box but their text is on the type scale.
- Brand artwork (Brand's specimens, posters, social graphics) draws the company's own typography: its sizes are
  the artwork's, not the app's.

## Page frame (app shell, C3b — binding)

Every area page inside the shell opens the same way. Use the shared components in
`src/lib/components/page/`; never hand-roll a header, breadcrumb or tab bar.

- **The one title slot (owner, 2026-12-20 — binding).** Every area's mark and title sit
  in the pane's **first 80px row, 24px from the pane's left edge, vertically centred** (so the
  32px mark is 24px from the top too: the same inset on both sides) —
  the same spot whether the area has a second sidebar or not:
  - **Standalone** (Calls, Calendar, Website, Projects, Contribute, What's new, the
    Company area, …): `PageFrame` (24px side inset, no padding above the header) +
    `PageHeader`, whose first row is that 80px row — mark (32px) + `h1` (22px medium),
    no "?" help button (owner 2026-12-22), a status pill only while the part is off, never "Active", then the `lead`
    switch, the actions right-aligned in the same row. The description and the tabs follow
    below it.
  - **Dialogs** (owner 2026-12-22): Dialog and AlertDialog are one panel (`dialogSurfaceClass`: colour, corners, text),
    16px of page on every side of a phone, and the footer ends in the intended action — last in the row, at the
    bottom of the column on a phone. Popovers, menus and selects keep 16px from the screen's edge.
  - **With a second sidebar** (Drive's rail; Messages' conversation list in its module):
    the sidebar's top row is the same row — `PageTitle` with `class="px-6"` — with a 1px
    hairline under it (an icon action such as "New message" at its right end). The
    sidebar's rows are inset so their icons line up under the mark (24px from the pane
    edge: list padding 12px + row padding 12px). The main pane's own header (a
    conversation's or folder's name) is also 80px with a hairline, so the two read as one
    band.
  - **`PageTitle`** (`src/lib/components/page/page-title.svelte`, also in the module UI
    kit) is that row alone; `PageHeader` renders it. Never hand-roll an area title.
  - A page inside `PageFrame` that does not open with a header keeps 24px above its first
    block (the frame drops its top padding only when the first child is a header,
    `data-page-head`), so nothing sits glued to the top.
- **`PageHeader`** — `h1` title (the area name: Website, Email, Brand, Assistant,
  Memory, Drive; Settings has its own layout, below; the dashboard at `/` greets by name
  instead, in the same row), an optional one-line plain-language description, an optional
  status pill (shown only when off), optional actions on the right of the title row, and optional sub-nav
  **tabs below** the header (`tabs` from `src/lib/shell/area-nav.ts`,
  `memory-surface-nav.ts`). One `h1` per page.
- **`StatusPill`** — the one status style: a bordered pill chip with a dot (`bg-success` when
  on, muted when off) and a short label ("Active", "Not active", "Connected").
- **`SectionHeader`** — the `h2` heading of a tab's content, (15px medium title, optional description; no rule on the left — owner
  2026-12-20) and optional actions
  (e.g. Roadmap's "Add item").
- **Back links** (`← Back to apps`, `← Back to runs`) appear only on detail pages, as a
  small muted link above the detail's `h2`. No breadcrumbs, no underlined text-link
  sub-navs.
- **Primary actions** use the primary token (`Button` default variant or
  `bg-primary text-primary-foreground`), never hard-coded black/neutral, so light, dark
  and a later change of the token reach them.

### Content width rule (polish P-3: full width is the rule)

- **`PageFrame`** — every area page uses the **full width** of the content pane:
  `px-4 sm:px-6` (24px; 16px on a phone), no padding above a header (its 80px row places
  the title; 24px above anything else), no centred `max-w-*` column. The header and the
  content share this frame, so the left edge never moves between pages. There is no width
  variant any more (the old `width="default"` centred `max-w-5xl` column and
  `width="full"` are gone).
- **Forms and reading text** inside it cap themselves at **`max-w-3xl`** (Website
  site/settings, detail pages) — left-aligned, never re-centred.
- **Card grids** (Brand styles, Website apps, the dashboard) grow their columns with the
  width (`sm:grid-cols-2 xl:grid-cols-3 …`) instead of capping the frame.
- App-style areas (Messages, Drive) and full-pane tools (the brand set editor) render
  their own panes without the frame's padding — their title still sits in the one title
  slot (above).
- **A switched-off module** opens inside the shell at its own URL (owner, 2026-12-20): the
  title slot with the module's mark in grey and a "Not active" pill, then one card (the
  mark, "{Name} is switched off", what it does, that nothing is lost). Owner/admins get
  "Switch on {Name}" (`kernel.module_activate`, Settings › Modules' own action) and "Open
  Settings › Modules" (its row highlighted); members read that an admin can switch it on.
  Nothing of the module loads (`$lib/server/plugins/page-guard`).
- The **assistant** is not a page: the shell's top bar ("Ask the company brain… ⌘K") opens
  it as a resizable panel on the right of every signed-in page. The brain and the chat are one
  thing (owner, 2026-12-23): asking — in the top bar or in an empty chat — starts a new
  conversation, a reply inside one continues it, older ones are in History. The button beside the
  bell only shows or hides the conversation; phones have none: a tap on the field opens the
  conversation full screen. Its linkable pages
  (`/assistant`, `/assistant/[id]`, `/assistant/activity`) use the frame like any area.

### Settings (owner, 2026-12-20 — the one exception to the page frame)

Settings is laid out like a settings app, not like an area:

- **Its own sidebar, inside the page.** The shell sidebar stays the main nav (Settings
  highlighted). Under the breadcrumb, the settings page has a second column on the left,
  `SectionSidebar` (`src/lib/components/page/`; the Email Studio's too, both folded into `SectionMenu` on a narrow pane): a search box narrowing the sections by
  name, and the sections this person may open in three groups — **You**, **Company**,
  **Server** (`groupedSettingsSections` in `settings-nav.ts`). It stays in view while the
  section scrolls; on a narrow pane (below `@3xl`) it sits above the section and its links
  wrap. No tabs.
- **A breadcrumb bar** across the top of the pane (Settings / group / section), then the section
  in **one wide centred column** (`max-w-[66rem]`) right of the settings sidebar, inputs at the
  column's full width.
- **`SettingsHeader`** opens every section page: the section's `h1`, a line under it, the
  page's main action on the right, a hairline below.
- **`SettingsField`** — a stacked field: label (`optional` adds "(optional)"), a help line,
  the control at full width.
- **`SettingsRows` + `SettingsRow`** — switches, choices and per-item actions: one bordered
  list, each row its title and help on the left, its control on the right.

The Company area (Members, Org chart, Company profile, …) keeps `PageFrame` + `CompanyHeader`.

### Signed-out and public pages

Login, signup, claim, invite and the signed-out error page use **`PublicFrame`** (or
`PublicSurface` for error pages): the shell's tokens (the app's white default), the shell's type, the one wordmark **`eigenEnterprise`** (`Wordmark`),
an `h1`, and a one-line subtitle. Login and signup both carry "← Back to home". The public
company site (`/s`) is for visitors: it is named after the company and its errors never
offer "Sign in".
