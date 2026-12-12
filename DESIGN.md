# Design System — CampusBite ("Saffron Kitchen" Crisp Architectural Editorial)

## 1. Visual Direction & Architectural World
- **Creative Direction:** **"Saffron Kitchen" Crisp Architectural Editorial** — warm toasted-parchment ledger pages, crisp `1.5px` espresso-charcoal ink rules (`#1D1C15`), sharp architectural corners (`4px–8px` max), flat tonal layering (zero blurry drop shadows or glassmorphism), saturated saffron-chili focal CTAs, and high-contrast turmeric-gold / dark-espresso feature blocks.
- **Layout Shell:** **Split Kitchen Ledger** on desktop (`>= 1024px`) — a sticky left brand & navigation rail (`280px` wide) pairing an oversized bold custom **CampusBite** logo lockup and dark espresso **Live Kitchen Status** block with a scrollable editorial main canvas.
- **Strict Constraints Enforced:** Zero plain `#FFFFFF` page backgrounds, zero neon/purple gradients or blurry ambient blobs, zero `rounded-full` pill badges (`999px`) on tags/categories/metadata, zero text overlays or scrims over food photography, and zero HTML strings in JavaScript.

## 2. Three-Layer Token Architecture

### Layer 1: Primitive Palette
- **Warm Toasted-Parchment Surfaces:**
  - `--parchment-cream`: `#FFF9EE` (Primary elevated editorial surface / cards)
  - `--parchment-toasted`: `#F3EDE2` (Primary page canvas & sticky ledger rail)
  - `--parchment-ledger`: `#EDE8DD` (Inset / ledger band / alternating row tint)
- **Espresso Ink & Crisp Borders:**
  - `--ink-espresso`: `#1D1C15` (Primary text, display headings, and `1.5px` solid structural borders)
  - `--ink-secondary`: `#474437` (Readable body copy — AAA/AA contrast on parchment surfaces)
  - `--ink-muted`: `#5D594B` (Metadata & tabular subtitles — > 6:1 contrast on `#FFF9EE` / `#F3EDE2`)
  - `--espresso-card`: `#333029` (Dark espresso high-contrast feature block & live status module)
- **Saturated Saffron-Chili & Turmeric-Gold:**
  - `--saffron-chili`: `#A52502` (Primary CTA fill & high-intent accent — `> 7:1` contrast with `#FFF9EE`)
  - `--saffron-bright`: `#C83E1B` (Interactive CTA focus / hover highlight / secondary chili rule)
  - `--saffron-tint`: `#FBEBE4` (Restrained chili tint for alert callouts & active badges)
  - `--turmeric-gold`: `#FFA93B` (High-contrast feature block & kitchen highlight fill paired strictly with `#1D1C15` ink)
  - `--turmeric-tint`: `#FFECC7` (Soft turmeric tint for pending cash / status badges)

### Layer 2 & 3: Typography, Shape & Elevation
- **Typography Scale:**
  - **Display Headings (`700` / `800`):** `"Syne", sans-serif`
  - **UI & Body Copy:** `"Plus Jakarta Sans", sans-serif`
  - **Prices, Tokens, Timers & Indices:** `"JetBrains Mono", ui-monospace, monospace` (`font-variant-numeric: tabular-nums`)
- **Shape & Borders:**
  - Sharp architectural geometry: `--radius-xs: 4px`, `--radius-sm: 4px`, `--radius-md: 6px`, `--radius-lg: 8px` (max `8px`, zero `999px`/`rounded-full` metadata pills)
  - Border weight: `1.5px solid #1D1C15` (`--border-ink`) across structural frames, cards, inputs, tables, and buttons
  - Depth: Flat tonal layering (`#FFF9EE` / `#F3EDE2` / `#EDE8DD` / `#333029` / `#FFA93B`) paired with crisp `1.5px` rules instead of blurry drop shadows

## 3. Responsive Breakpoints Tested
- **Mobile (`360px`, `375px`, `390px`, `430px`):** Sticky header masthead + hamburger drawer + sticky customer bottom navigation bar; stacked full-width filter/action grids and mobile card layouts for admin tables with zero horizontal overflow.
- **Tablet (`768px`):** Adaptive two-column food grids and clean responsive ledger spacing.
- **Desktop (`1024px`, `1280px`, `1440px`, `1920px`):** Full **Split Kitchen Ledger** layout (`280px` sticky left brand & navigation rail + scrollable editorial canvas).
