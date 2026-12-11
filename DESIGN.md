# Design System — CampusBite Smart College Canteen

## 1. Visual Direction & Personality
- **Product Identity:** Campus food-ordering SaaS platform built for peak campus break rushes (Students picking up by token, Teachers receiving timed 20-minute room delivery, Canteen Admins operating live kitchen queues & catalog inventory).
- **Character:** Editorial culinary clarity meets Stripe-clean SaaS discipline — warm hospitality surfaces paired with deep forest green (`#112A24`) authority and vibrant tangerine (`#C84309`) interactive focal accents.
- **No-Slop Discipline:** Zero gradients on chrome, zero glassmorphism blobs, zero emoji UI chrome, single-family Lucide icons at fixed stroke, sentence-case clear UI copy, and tabular numeric discipline everywhere prices, tokens, and timers appear.

## 2. Three-Layer Token Architecture

### Layer 1: Primitive Palette
- **Neutral Ramp (Warm Alabaster-Stone):**
  - `--stone-0`: `#FFFFFF`
  - `--stone-50`: `#F7F8F6`
  - `--stone-100`: `#EEF1ED`
  - `--stone-200`: `#E1E6E0`
  - `--stone-300`: `#CBD2C9`
- **Forest Green & Dark Charcoal Ramp:**
  - `--forest-950`: `#0B1D18`
  - `--forest-900`: `#112A24`
  - `--forest-800`: `#1A3E35`
  - `--forest-100`: `#E6EFEA`
  - `--charcoal-900`: `#132024`
  - `--charcoal-800`: `#1C2F34`
- **Vibrant Tangerine Accent Ramp:**
  - `--tangerine-600`: `#C84309` (AA >= 4.8:1 with white `#FFFFFF`)
  - `--tangerine-700`: `#A43405`
  - `--tangerine-500`: `#EA580C` (indicators / active borders)
  - `--tangerine-50`: `#FFF4ED`
- **Typography Scale & Families:**
  - Display: `"Outfit"` (weights `500`, `600`, `700`)
  - UI & Body: `"Manrope"` (weights `400`, `500`, `600`, `700`)
  - Tokens / Timers / Amounts: `"JetBrains Mono"` (`tabular-nums`)

### Layer 2 & 3: Semantic & Component Tokens
- `--bg-canvas: var(--stone-50)` | `--bg-surface: var(--stone-0)` | `--bg-subtle: var(--stone-100)`
- `--brand-pine: var(--forest-900)` | `--brand-navy: var(--charcoal-900)` | `--accent: var(--tangerine-600)`
- `--text-primary: #141A18` | `--text-secondary: #42504B` | `--text-muted: #61706B`
- `--border-hairline: rgba(17, 42, 36, 0.10)` | `--border-strong: rgba(17, 42, 36, 0.20)`
- Spacing strictly follows the 4px/8px scale (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64`).
- Nested border radii (`--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`, `--radius-xl: 18px`).

## 3. Responsive Breakpoints Tested
- Mobile: `360px`, `375px`, `390px`, `430px` (Bottom navigation bar on customer pages, 2x2 admin top navigation, responsive stacked/card tables, zero horizontal scroll)
- Tablet: `768px`, `1024px` (2-column food cards & split panels, adaptive grids)
- Laptop & Desktop: `1280px`, `1440px`, `1920px` (Sidebar SaaS admin console, multi-column food grids, sticky cart/checkout summaries)
