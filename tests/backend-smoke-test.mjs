import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PICKUP_TIME_SLOTS, isValidPickupSlot } from "../backend/lib/security.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "..", "backend");

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  const testPort = 14829;
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      PORT: String(testPort),
      ALLOWED_ORIGINS: "*",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "test_anon_key",
      SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key",
      BREVO_API_KEY: "test_brevo_key",
      BREVO_SENDER_EMAIL: "canteen@example.edu",
      OTP_PEPPER: "test_pepper_32_characters_long_abc",
      RAZORPAY_KEY_ID: "rzp_test_123",
      RAZORPAY_KEY_SECRET: "rzp_secret_123",
      RAZORPAY_WEBHOOK_SECRET: "wh_secret_123",
      ADMIN_BOOTSTRAP_SECRET: "admin_bootstrap_secret_123456",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("Backend startup timeout: " + out)), 8000);
    proc.stdout.on("data", (d) => {
      out += d.toString();
      if (out.includes(`listening on port ${testPort}`)) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on("data", (d) => {
      out += d.toString();
    });
  });

  const base = `http://127.0.0.1:${testPort}`;
  try {
    const healthRes = await fetch(`${base}/health`);
    const healthJson = await healthRes.json();
    assert(healthRes.status === 200 && healthJson.ok === true, "GET /health failed");

    const invalidEmailRes = await fetch(`${base}/api/send-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", purpose: "register", role: "student" }),
    });
    assert(invalidEmailRes.status === 400, `Expected 400 for invalid email, got ${invalidEmailRes.status}`);

    const adminRegRes = await fetch(`${base}/api/send-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "hacker@college.edu", purpose: "register", role: "admin" }),
    });
    assert(adminRegRes.status === 403, `Expected 403 blocking public admin registration, got ${adminRegRes.status}`);

    const noJwtOrderRes = await fetch(`${base}/api/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [] }),
    });
    assert(noJwtOrderRes.status === 401, `Expected 401 without JWT on /api/create-order, got ${noJwtOrderRes.status}`);

    const badLoginRes = await fetch(`${base}/api/login-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bad-email", password: "" }),
    });
    assert(badLoginRes.status === 400, `Expected 400 on invalid /api/login-password payload, got ${badLoginRes.status}`);

    const noJwtSetPwRes = await fetch(`${base}/api/set-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "Password123!" }),
    });
    assert(noJwtSetPwRes.status === 401, `Expected 401 without JWT on /api/set-password, got ${noJwtSetPwRes.status}`);

    const badWebhookRes = await fetch(`${base}/api/razorpay-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": "invalid_sig" },
      body: JSON.stringify({ event: "payment.captured" }),
    });
    assert(badWebhookRes.status === 401, `Expected 401 on invalid webhook signature, got ${badWebhookRes.status}`);

    // Verify 6:00 AM - 8:00 PM pickup slot bounds strictly enforced
    assert(PICKUP_TIME_SLOTS.length === 28, `Expected 28 half-hour slots (6 AM-8 PM), got ${PICKUP_TIME_SLOTS.length}`);
    assert(PICKUP_TIME_SLOTS[0] === "06:00-06:30" && PICKUP_TIME_SLOTS.at(-1) === "19:30-20:00", "Pickup schedule bounds mismatch");
    assert(isValidPickupSlot("06:00-06:30") && isValidPickupSlot("11:00-11:30") && isValidPickupSlot("19:30-20:00"), "Valid 6 AM-8 PM slot rejected");
    assert(!isValidPickupSlot("05:30-06:00") && !isValidPickupSlot("20:00-20:30") && !isValidPickupSlot(""), "Out-of-hours pickup slot accepted");

    console.log("BACKEND EXPRESS SMOKE TESTS PASSED: /health, validation, login-password guard, set-password JWT guard, admin-reg block, JWT guard, webhook HMAC guard, 6AM-8PM schedule bounds.");
  } finally {
    proc.kill();
  }
}

main().catch((err) => {
  console.error("BACKEND SMOKE TEST FAILED:", err);
  process.exit(1);
});
