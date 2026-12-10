# Design System — CampusBite

## Direction & Visual World
- **Surface Mode:** Persuade (`index.html`), Operate (`login`, `register`, `student-dashboard`, `teacher-dashboard`, `food-details`, `cart`, `checkout`, `order-tracking`, `order-history`, `admin-*`), Read/Document (`receipt.html`).
- **Character:** Crisp campus hospitality — grounded, fast under break-time crowds, legible in bright daylight and indoor fluorescent canteen counters.
- **Color Strategy:** Crisp pine-tinted daylight canvas (`#F6F8F7`) with pure white surfaces (`#FFFFFF`) and stone panels (`#ECEFEA`), anchored by deep campus forest-pine (`#112A24`) and deep collegiate navy (`#0F2033`), accented selectively with burnt terracotta (`#C2410C` — >=5.0:1 contrast with white text).

## Tokens
- **Canvas:** `#F6F8F7` | **Surface:** `#FFFFFF` | **Subtle:** `#ECEFEA`
- **Primary Pine:** `#112A24` | **Admin Navy:** `#0F2033` | **Accent:** `#C2410C` (`hover: #9A3412`, `soft: #FFF2EC`)
- **Text:** `#13201C` (primary), `#43524D` (secondary), `#5F6E69` (muted)
- **Borders:** `rgba(17, 42, 36, 0.11)` hairline, `rgba(17, 42, 36, 0.22)` strong
- **Status:** Success `#15803D`, Warning `#B45309`, Danger `#B91C1C`, Info `#1D4ED8`

## Typography
- **Display / Headings:** `Bricolage Grotesque`, sans-serif (weights 500, 600, 700)
- **Body / UI:** `Public Sans`, sans-serif (weights 400, 500, 600, 700)
- **Tokens / Counters / Timers:** `JetBrains Mono`, monospace (`font-variant-numeric: tabular-nums`)

## Layout & Spacing
- 4px/8px grid (`4, 8, 12, 16, 20, 24, 32, 48, 64, 96`)
- Radii: `--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`, `--radius-pill: 999px`
- Min interactive tap height: `44px`
- Strict separation: HTML `<template>` elements provide all dynamic markup; JavaScript uses DOM cloning and `.textContent` exclusively.
