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
