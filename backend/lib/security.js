import crypto from "node:crypto";

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Generates an unbiased cryptographically random 6-digit numeric OTP.
 */
export function generateSixDigitOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function sha256Hex(input) {
  return crypto.createHash("sha256").update(String(input)).digest("hex");
}

export function hashOtp(email, purpose, otp, pepper) {
  return sha256Hex(`${normalizeEmail(email)}:${purpose}:${otp}:${pepper}`);
}

export function hmacSha256Hex(secret, message) {
  return crypto.createHmac("sha256", String(secret)).update(String(message)).digest("hex");
}

export function timingSafeEqualHex(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length || strA.length === 0) return false;
  const bufA = Buffer.from(strA, "utf8");
  const bufB = Buffer.from(strB, "utf8");
  return crypto.timingSafeEqual(bufA, bufB);
}

export function maskEmail(email) {
  const [local, domain] = String(email || "").split("@");
  if (!domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

export const PICKUP_TIME_SLOTS = [
  "06:00-06:30", "06:30-07:00", "07:00-07:30", "07:30-08:00",
  "08:00-08:30", "08:30-09:00", "09:00-09:30", "09:30-10:00",
  "10:00-10:30", "10:30-11:00", "11:00-11:30", "11:30-12:00",
  "12:00-12:30", "12:30-13:00", "13:00-13:30", "13:30-14:00",
  "14:00-14:30", "14:30-15:00", "15:00-15:30", "15:30-16:00",
  "16:00-16:30", "16:30-17:00", "17:00-17:30", "17:30-18:00",
  "18:00-18:30", "18:30-19:00", "19:00-19:30", "19:30-20:00",
];

const VALID_PICKUP_SLOT_SET = new Set(PICKUP_TIME_SLOTS);

export function isValidPickupSlot(slot) {
  return VALID_PICKUP_SLOT_SET.has(String(slot || "").trim());
}
