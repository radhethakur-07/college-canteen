# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated-by-user: HTML5, CSS3, Vanilla JavaScript (ES6+), Supabase (Auth, PostgreSQL with RLS, Storage, Edge Functions), Brevo Transactional Email API, Razorpay Checkout & Webhooks, Lucide icons.

## Users

- **Students:** College students pre-ordering canteen food before break time, paying via Cash at Counter or Razorpay (UPI/Cards/Net Banking), and collecting orders at the counter using a sequential token number (e.g., C102).
- **Teachers:** Faculty members pre-ordering meals and refreshments for direct delivery by canteen staff to their designated classroom, cabin, or staffroom within a server-backed 20-minute delivery window.
- **Admins:** Authorized canteen administrators (no public signup) managing users, food catalog items/pricing/availability, incoming pickup and delivery orders, COD cash collection verification, and revenue analytics with full audit trails.

## Product Purpose

Eliminate overcrowding and long break-time queues at college canteen counters by providing separate pre-ordering workflows for students (token pickup) and teachers (location delivery), backed by real-time order tracking, verified email OTP authentication, and authoritative server-side pricing and payments.

## Positioning

A role-aware campus canteen pre-ordering system combining server-verified email OTP onboarding (Brevo + Supabase Auth), sequential counter tokens (`C101+`) for students, and live server-timestamped 20-minute delivery countdowns for teachers under strict PostgreSQL RLS security.

## Operating Context

Used on campus across mobile phones, laptops, and canteen admin terminals during peak break rushes; requires clear food photography, single-tap cart adjustments, live Realtime order status visibility, printable/PDF digital receipts, and strict separation of HTML, CSS, and Vanilla JS.

## Capabilities and Constraints

- Strict separation: zero HTML markup inside JavaScript files; dynamic rendering via HTML `<template>` elements and DOM APIs.
- All OTP generation/verification (Brevo 6-digit, 5-min expiry, cooldown, rate limit, no reuse) and payment creation/verification (Razorpay Orders + HMAC signature + Webhook) run strictly on server-side Supabase Edge Functions.
- Order totals and token numbers are generated server-side/in-database; client prices are never trusted.
- No public admin registration route; admin accounts are provisioned only via controlled bootstrap/server admin procedures.

## Brand Commitments

- Name: CampusBite — Smart College Canteen Management System
- Visual palette direction from brief: Deep navy / dark forest green primary (`#112A24` & `#0F2033`), warm orange accent (`#C2410C`), warm neutral paper/stone surfaces (`#FAF8F4`, `#FFFFFF`, `#F2EFE9`).

## Evidence on Hand

- Local bespoke editorial food photography in `assets/images/` for campus canteen hero and seeded menu items across all 6 categories (Breakfast, Snacks, Fast Food, Beverages, Meals, Desserts).
- Local vendored libraries in `js/vendor/` (`lucide`, `@supabase/supabase-js`, `chart.js`, `jspdf`).

## Product Principles

1. Server authority first: identity roles, OTP validity, menu prices, tokens, payment capture, and countdown timestamps originate in PostgreSQL and Edge Functions.
2. Role clarity without duplication: students and teachers share a unified high-craft menu & cart engine while diverging clearly at checkout fulfillment (Token Pickup vs. Location Delivery) and tracking.
3. Zero markup in scripts: HTML owns structure (`<template>`), CSS owns presentation, ES6+ modules own state and behavior.
4. Graceful offline/unconfigured transparency: never fake OTPs or payments when external credentials are unset; surface actionable configuration guidance clearly.

## Accessibility & Inclusion

- Semantic landmarks, visible `:focus-visible` outlines, >=44px touch targets on interactive controls, `tabular-nums` on prices/tokens/timers, ARIA live regions for toasts and live status updates, and `prefers-reduced-motion` support.
