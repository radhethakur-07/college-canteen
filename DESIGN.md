# Design System — CampusBite Smart College Canteen

## 1. Visual Direction & Editorial Personality
- **Creative Direction:** Modern Editorial Food Commerce paired with restrained, tactile SaaS clarity — warm paper hospitality surfaces, deep botanical ink, pine authority, muted sage structure, and selective wine highlights.
- **Craft Discipline:** Zero unprompted orange, zero neon or purple/blue gradients, zero frosted blobs or glowing borders, zero emoji UI chrome, crisp architectural border geometry (`2px–8px`), uncovered editorial food photography, and clean Fraunces × DM Sans × IBM Plex Mono typographic hierarchy.

## 2. Three-Layer Token Architecture

### Layer 1: Primitive Palette
- **Warm Paper & Clean Surfaces:**
  - `--paper-cream`: `#F4F0E7` (Warm Paper page canvas)
  - `--surface-ivory`: `#FFFEFA` (Clean Paper elevated surface)
  - `--surface-warm`: `#ECE6D9` (Subtle inset / hover wash)
  - `--border-hairline-token`: `#DCDDD4` (Architectural 1px hairline)
  - `--border-rule`: `#C9CAC0` (Strong hairline border)
- **Botanical Ink, Forest Pine & Sage:**
  - `--ink-deep`: `#1D211E` (Primary reading ink)
  - `--ink-secondary`: `#58605A` (Tuned from `#68716B` for >= 4.5:1 AA contrast across both `#F4F0E7` and `#FFFEFA`)
  - `--ink-muted`: `#636C66`
  - `--pine-900`: `#233C32` (Botanical Forest Pine primary action & band surface)
  - `--pine-950`: `#1A2E26`
  - `--pine-800`: `#2D4C40`
  - `--sage-200`: `#DAE2D7` (Muted Sage subtle section/nav surface)
  - `--sage-100`: `#E8EDE6`
- **Restrained Wine Accent:**
  - `--wine-600`: `#8C3F46` (Selective Wine accent — >= 7:1 on `#FFFEFA`)
  - `--wine-700`: `#743137` (Wine hover state)
  - `--wine-50`: `#F7ECED` (Soft Wine tint)

### Layer 2 & 3: Semantic & Component Tokens
- `--bg-canvas: var(--paper-cream)` | `--bg-surface: var(--surface-ivory)` | `--bg-subtle: var(--sage-100)` | `--bg-sage: var(--sage-200)`
- `--brand-pine: var(--pine-900)` | `--brand-navy: var(--ink-deep)` | `--accent: var(--wine-600)`
- `--text-primary: var(--ink-deep)` | `--text-secondary: var(--ink-secondary)` | `--text-muted: var(--ink-muted)` | `--text-inverse: #FFFEFA`
- **Typography Scale & Families:**
  - Display / Editorial Headings: `"Fraunces", Georgia, serif` (weights `400, 500, 600, 700` with optical sizing)
  - UI & Body Copy: `"DM Sans", system-ui, sans-serif` (weights `400, 500, 600, 700`)
  - Data, Tokens & Countdowns: `"IBM Plex Mono", ui-monospace, monospace` (`tabular-nums`)
- **Spacing, Radii & Elevation:**
  - 4px / 8px spatial rhythm (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80`)
  - Restraint radii (`--radius-xs: 3px`, `--radius-sm: 4px`, `--radius-md: 6px`, `--radius-lg: 8px`, `--radius-xl: 10px`) — reserving `999px` strictly for live status dots and tiny numeric cart counters
  - Whisper-quiet surface shadows paired with `1px solid #DCDDD4` architectural hairlines

## 3. Responsive Breakpoints Tested
- **Mobile:** `360px`, `375px`, `390px`, `430px` (Mobile bottom navigation bar on customer portals, 2x2 admin navigation strip, card-stacked data tables, zero horizontal overflow)
- **Tablet:** `768px`, `1024px` (Adaptive multi-column grids, `minmax(0, ...)` grid containment)
- **Laptop & Desktop:** `1280px`, `1440px`, `1920px` (Editorial split landing hero, SaaS admin sidebar layout, sticky cart/checkout summaries)
