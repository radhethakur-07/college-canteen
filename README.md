# CampusBite — Smart College Canteen Management System

A full-stack college canteen pre-ordering, live tracking, payment, and administration web application structured cleanly into **`frontend/`** (static HTML5, CSS3, Vanilla JS ES6+ for Vercel/Netlify) and **`backend/`** (Node.js Express server in pure JavaScript for Render + Supabase SQL migrations).

---

## 1. Project Overview

CampusBite eliminates break-time counter crowding by allowing students and teachers to browse the live canteen menu, add items to a persistent cart, pay online or in cash, and track fulfillment in real time:
- **Students** receive sequential counter pickup tokens (`C101`, `C102`, ...) and collect orders when marked Ready for Pickup.
- **Teachers** place **DELIVERY** orders routed to their designated classroom, cabin, or staffroom, tracked with a **server-timestamped 20-minute countdown timer** that persists across browser refreshes.
- **Administrators** operate an isolated management console (with no public admin signup) covering analytics, user management, menu catalog/storage uploads, live order queue transitions, COD cash verification, and an immutable audit trail.

---

## 2. Features

- **Mandatory Registration OTP + Flexible Returning Sign-In**:
  - First-time **Student** and **Teacher** signups require mandatory 6-digit Brevo Email OTP verification (5-minute expiry, 45-second cooldown, rate limiting, hashed OTP storage) and password creation during profile setup.
  - Returning users sign in immediately via **Email & Password**, with an optional **Login with OTP** tab and password management inside Profile settings.
- **Role-Locked Onboarding**:
  - Separate **Student** and **Teacher** registration flows.
  - Duplicate email, Roll Number, and Teacher ID prevention at both Express backend and PostgreSQL unique-index layers.
- **Dynamic Food Menu & Persistent Cart**:
  - Categories (`Breakfast`, `Snacks`, `Fast Food`, `Beverages`, `Meals`, `Desserts`), search, price/prep-time sorting, availability filtering, and live Supabase Realtime availability sync.
  - Persistent cart synced across `localStorage` and PostgreSQL (`carts` & `cart_items`), validating prices strictly against `food_items` on the backend.
- **Checkout, Payments & Sequential Tokens**:
  - **Cash at Counter** (Students) / **Cash on Delivery** (Teachers) with `PENDING` payment status until collected.
  - **Razorpay Online Payment** (UPI, UPI QR, UPI ID/Collect, Cards, Net Banking) with server-created orders, HMAC-SHA256 signature verification, Razorpay Payments API capture verification, and webhook reconciliation.
  - Sequential counter token generation (`C101+`) backed by PostgreSQL sequence `order_token_seq`.
- **Digital Receipts, PDF Export & Live Tracking**:
  - Printable receipts and client-side PDF download (`CampusBite-Receipt-<token>.pdf`).
  - Live Supabase Realtime order timeline and server-synced 20-minute teacher delivery countdown (`DELIVERED` on completion, `00:00 DELAYED` if elapsed without delivery).
- **Admin Management Suite**:
  - Analytics overview with 9 KPIs and Chart.js visualizations.
  - User directory with profile/order history inspection and disable/reactivate controls.
  - Food catalog CRUD, Supabase Storage image upload (`food-images`), Sold Out toggle, Archive, and Delete.
  - Live order queue with workflow actions, COD collection confirmation, and `admin_audit_logs`.

---

## 3. Folder Structure

```text
smart-college-canteen/
├── frontend/                   # Deploy to Vercel / Netlify / Cloudflare Pages
│   ├── index.html
│   ├── login.html
│   ├── register.html
│   ├── student-dashboard.html
│   ├── teacher-dashboard.html
│   ├── food-details.html
│   ├── cart.html
│   ├── checkout.html
│   ├── receipt.html
│   ├── order-tracking.html
│   ├── order-history.html
│   ├── admin-dashboard.html
│   ├── admin-users.html
│   ├── admin-menu.html
│   ├── admin-orders.html
│   ├── css/
│   ├── js/
│   │   ├── vendor/             # Vendored lucide, supabase-js, chart.js, jspdf
│   │   ├── config.js           # Public frontend config (SUPABASE_URL, SUPABASE_ANON_KEY, BACKEND_URL, RAZORPAY_KEY_ID)
│   │   └── ...                 # Pure ES6+ modules (zero HTML inside JS)
│   └── assets/
│       ├── icons/
│       └── images/
│
├── backend/                    # Deploy to Render (Node.js Web Service)
│   ├── package.json
│   ├── server.js               # Express server + CORS + rawBody capture + /health
│   ├── render.yaml             # Render service blueprint
│   ├── .env.example
│   ├── lib/
│   │   ├── security.js
│   │   └── supabaseAdmin.js
│   ├── routes/
│   │   ├── otp.js              # /api/send-otp, /api/verify-otp, /api/login-password
│   │   ├── profile.js          # /api/complete-profile, /api/set-password
│   │   ├── orders.js           # /api/create-order
│   │   ├── payments.js         # /api/verify-payment, /api/razorpay-webhook
│   │   └── admin.js            # /api/admin-manage-order, /api/admin-manage-user, /api/create-admin
│   └── supabase/
│       └── migrations/
│           ├── 202612100001_initial_schema.sql
│           ├── 202612100002_rls_and_functions.sql
│           └── 202612100003_seed_and_storage.sql
│
├── scripts/
│   ├── dev-server.mjs
│   └── verify-static.mjs
├── tests/
│   ├── backend-smoke-test.mjs
│   └── e2e-browser-tests.mjs
├── PRODUCT.md
├── DESIGN.md
└── README.md
```

---

## 4. Technologies Used

- **Frontend:** HTML5 (`<template>`-driven rendering, zero HTML inside JS), CSS3, Vanilla JavaScript (ES6+ modules), Lucide Icons, Chart.js, jsPDF.
- **Backend:** Node.js (v20+), Express 4, Pure JavaScript (ES Modules), `@supabase/supabase-js`.
- **Database & Realtime:** Supabase Auth, PostgreSQL 15+ with Row Level Security (RLS), Supabase Storage, Supabase Realtime.
- **Email OTP:** Brevo Transactional Email API v3.
- **Payments:** Razorpay Checkout SDK, Orders API, Payments API, and Webhooks.

---

## 5. Supabase Database Setup (SQL Migrations)

1. Create a project in [Supabase Dashboard](https://supabase.com/dashboard).
2. Open **SQL Editor** and run these 3 migrations in exact order:
   1. `backend/supabase/migrations/202612100001_initial_schema.sql`
   2. `backend/supabase/migrations/202612100002_rls_and_functions.sql`
   3. `backend/supabase/migrations/202612100003_seed_and_storage.sql`
3. From **Project Settings → API**, note `Project URL`, `anon/public` key, and `service_role` key.

---

## 6. Brevo & Razorpay Setup

- **Brevo:** Verify your sender email under **Senders, Domains & Dedicated IPs** and generate a v3 API Key under **SMTP & API → API Keys**.
- **Razorpay:** In **Account & Settings → API Keys**, generate `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Under **Webhooks**, point a webhook to `https://<your-render-backend>.onrender.com/api/razorpay-webhook` with events `payment.captured`, `order.paid`, and `payment.failed`.

---

## 7. Backend Deployment on Render (`backend/`)

1. Push your project to GitHub.
2. In [Render Dashboard](https://dashboard.render.com/), choose **New + → Web Service** and connect your repository.
3. Configure:
   - **Root Directory:** `backend`
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
4. Add Environment Variables from `backend/.env.example`:
   - `ALLOWED_ORIGINS` (set to your live Vercel URL, e.g. `https://campusbite.vercel.app`, or `*` initially)
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`
   - `OTP_PEPPER` (random 32+ char string)
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - `ADMIN_BOOTSTRAP_SECRET` (random 32+ char string)
5. Deploy and verify `https://<your-render-backend>.onrender.com/health` returns `{"ok":true}`.

---

## 8. Create the First Admin Account Securely

There is **no public admin registration page**. Once your Render backend is live, call `POST /api/create-admin`:

```powershell
$headers = @{
  "Content-Type" = "application/json"
  "x-admin-bootstrap-secret" = "<YOUR_ADMIN_BOOTSTRAP_SECRET>"
}
$body = '{"email":"admin@yourcollege.edu","full_name":"Canteen Admin","phone":"+919999999999","password":"StrongAdminPassword123!"}'
Invoke-RestMethod -Method Post -Uri "https://<your-render-backend>.onrender.com/api/create-admin" -Headers $headers -Body $body
```

---

## 9. Frontend Deployment on Vercel (`frontend/`)

1. Update `frontend/js/config.js` with your public credentials:
   ```js
   SUPABASE_URL: "https://<your-project-ref>.supabase.co",
   SUPABASE_ANON_KEY: "<your-supabase-anon-key>",
   BACKEND_URL: "https://<your-render-backend>.onrender.com",
   RAZORPAY_KEY_ID: "rzp_test_xxxxxxxx",
   ```
2. Deploy only the `frontend` folder (`Root Directory: frontend` in Vercel, no build command needed):
   ```powershell
   cd frontend
   npx vercel --prod
   ```
3. Add your Vercel URL to `ALLOWED_ORIGINS` on Render and to Supabase **Authentication → URL Configuration**.

---

## 10. Local Development & Testing

```powershell
# Terminal 1: Start Backend (requires backend/.env)
cd backend
npm run dev

# Terminal 2: Start Frontend static server
node scripts/dev-server.mjs

# Run automated verification suites
node scripts/verify-static.mjs
node tests/backend-smoke-test.mjs
node tests/e2e-browser-tests.mjs
```

---

## 11. Android Application & GitHub Releases Download

CampusBite is also packaged as an Android application (`com.radhethakur.campusbite`) wrapping the live Vercel deployment with Razorpay/UPI support, PDF receipt downloads, file uploads, pull-to-refresh, and offline recovery.

- **Download Latest Android APK:** [GitHub Releases (Latest)](https://github.com/radhethakur-07/college-canteen/releases/latest)
- **All Releases & Checksums:** [All CampusBite Releases](https://github.com/radhethakur-07/college-canteen/releases)
- **Setup, Keystore Signing & Release Guide:** See [ANDROID_RELEASE.md](ANDROID_RELEASE.md) for local debug builds, release keystore setup, required GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), and semantic release tag commands (`v1.0.0`, `v1.0.1`, etc.).
