/**
 * CampusBite Public Frontend Configuration
 *
 * IMPORTANT SECURITY RULE:
 * Only public/publishable values belong here.
 * NEVER place SUPABASE_SERVICE_ROLE_KEY, BREVO_API_KEY, RAZORPAY_KEY_SECRET,
 * or RAZORPAY_WEBHOOK_SECRET in frontend JavaScript.
 */
const runtimeOverrides = window.__CANTEEN_CONFIG__ || {};

export const APP_CONFIG = {
  CANTEEN_NAME: runtimeOverrides.CANTEEN_NAME || "CampusBite College Canteen",
  CANTEEN_TAGLINE: runtimeOverrides.CANTEEN_TAGLINE || "Central Block Counter & Faculty Delivery",
  CURRENCY: "INR",
  CURRENCY_SYMBOL: "\u20B9",
  SUPABASE_URL: runtimeOverrides.SUPABASE_URL || "https://vsxozncqhitivatmaukt.supabase.co",
  SUPABASE_ANON_KEY: runtimeOverrides.SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzeG96bmNxaGl0aXZhdG1hdWt0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MDIxOTIsImV4cCI6MjExMjQ3ODE5Mn0.VXIaUC7qRabuiOjEvF7vjuCpTRQHBdzZJLzVetgkFSU",
  // Set BACKEND_URL to your Render Web Service URL (e.g. "https://campusbite-backend.onrender.com")
  BACKEND_URL: runtimeOverrides.BACKEND_URL || "https://college-canteen-z7s3.onrender.com",
  RAZORPAY_KEY_ID: runtimeOverrides.RAZORPAY_KEY_ID || "rzp_test_RN3va01o604d4d",
  TEACHER_DELIVERY_MINUTES: 20,
  MAX_ITEM_QTY: 20,
};

export function isSupabaseConfigured() {
  const url = String(APP_CONFIG.SUPABASE_URL || "");
  const key = String(APP_CONFIG.SUPABASE_ANON_KEY || "");
  return (
    url.startsWith("http") &&
    !url.includes("your-project-ref") &&
    key.length > 20 &&
    !key.includes("your-supabase-anon-key")
  );
}

export function isBackendConfigured() {
  const bUrl = String(APP_CONFIG.BACKEND_URL || "");
  return bUrl.startsWith("http") && !bUrl.includes("your-render-backend");
}
