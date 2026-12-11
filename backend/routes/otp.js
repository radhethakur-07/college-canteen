import { Router } from "express";
import { asyncRoute, getSupabaseClients, HttpError } from "../lib/supabaseAdmin.js";
import {
  generateSixDigitOtp,
  hashOtp,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  timingSafeEqualHex,
} from "../lib/security.js";

const router = Router();
const OTP_EXPIRY_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 45;
const HOURLY_RATE_LIMIT = 5;

router.post(
  "/send-otp",
  asyncRoute(async (req, res) => {
    const rawEmail = String(req.body?.email ?? "");
    const purpose = String(req.body?.purpose ?? "");
    const role = req.body?.role ? String(req.body.role).trim().toLowerCase() : null;

    const email = normalizeEmail(rawEmail);
    if (!isValidEmail(email)) {
      throw new HttpError(400, "Please enter a valid email address.");
    }

    if (purpose !== "register" && purpose !== "login") {
      throw new HttpError(400, "Invalid OTP purpose.");
    }

    if (purpose === "register" && role !== "student" && role !== "teacher") {
      throw new HttpError(403, "Public registration is only available for Students and Teachers.");
    }

    const brevoApiKey = process.env.BREVO_API_KEY;
    const brevoSenderEmail = process.env.BREVO_SENDER_EMAIL;
    const brevoSenderName = process.env.BREVO_SENDER_NAME || "CampusBite College Canteen";
    const otpPepper = process.env.OTP_PEPPER || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

    if (!brevoApiKey || !brevoSenderEmail) {
      throw new HttpError(
        500,
        "Email OTP service is not configured on the backend (missing BREVO_API_KEY or BREVO_SENDER_EMAIL)."
      );
    }

    const { supabaseAdmin } = getSupabaseClients();

    const { data: existingProfile, error: profErr } = await supabaseAdmin
      .from("profiles")
      .select("id, role, is_active, profile_completed")
      .ilike("email", email)
      .maybeSingle();

    if (profErr) {
      throw new HttpError(500, "Unable to verify account status.");
    }

    if (purpose === "register" && existingProfile?.profile_completed) {
      throw new HttpError(409, "An account with this email already exists. Please sign in instead.");
    }

    if (purpose === "login") {
      if (!existingProfile || !existingProfile.profile_completed) {
        throw new HttpError(404, "No verified account found for this email. Please register first.");
      }
      if (!existingProfile.is_active) {
        throw new HttpError(403, "This account has been disabled by the canteen administrator.");
      }
    }

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: recentOtps, error: recentErr } = await supabaseAdmin
      .from("otp_verifications")
      .select("id, created_at")
      .ilike("email", email)
      .gte("created_at", oneHourAgo)
      .order("created_at", { ascending: false });

    if (recentErr) {
      throw new HttpError(500, "Unable to check OTP rate limits.");
    }

    if (recentOtps && recentOtps.length > 0) {
      const lastSentMs = new Date(recentOtps[0].created_at).getTime();
      const elapsedSeconds = Math.floor((Date.now() - lastSentMs) / 1000);
      if (elapsedSeconds < RESEND_COOLDOWN_SECONDS) {
        const retryAfter = RESEND_COOLDOWN_SECONDS - elapsedSeconds;
        return res.status(429).json({
          error: `Please wait ${retryAfter} seconds before requesting another OTP.`,
          retry_after_seconds: retryAfter,
        });
      }

      if (recentOtps.length >= HOURLY_RATE_LIMIT) {
        return res.status(429).json({
          error: "Too many OTP requests for this email. Please try again in an hour.",
          retry_after_seconds: 3600,
        });
      }
    }

    await supabaseAdmin
      .from("otp_verifications")
      .update({ is_invalidated: true })
      .ilike("email", email)
      .eq("purpose", purpose)
      .is("consumed_at", null)
      .eq("is_invalidated", false);

    const otp = generateSixDigitOtp();
    const otpHash = hashOtp(email, purpose, otp, otpPepper);
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();
    const forwardedFor = req.headers["x-forwarded-for"];
    const requestIp =
      (Array.isArray(forwardedFor) ? forwardedFor[0] : String(forwardedFor || ""))
        .split(",")[0]
        ?.trim() || req.ip || null;

    const intendedRole = purpose === "register" ? role : existingProfile?.role ?? null;

    const { data: insertedOtp, error: insertErr } = await supabaseAdmin
      .from("otp_verifications")
      .insert({
        email,
        purpose,
        intended_role: intendedRole,
        otp_hash: otpHash,
        expires_at: expiresAt,
        request_ip: requestIp,
      })
      .select("id")
      .single();

    if (insertErr || !insertedOtp) {
      throw new HttpError(500, "Failed to create verification challenge.");
    }

    const actionLabel =
      purpose === "register" ? "complete your registration" : "sign in to your account";
    const brevoPayload = {
      sender: { name: brevoSenderName, email: brevoSenderEmail },
      to: [{ email }],
      subject: `${otp} is your CampusBite verification code`,
      htmlContent: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #F6F8F7; color: #13201C; border-radius: 12px; border: 1px solid #DFE4DE;">
          <div style="font-size: 18px; font-weight: 700; color: #112A24; margin-bottom: 12px;">CampusBite College Canteen</div>
          <p style="font-size: 15px; line-height: 1.5; margin: 0 0 18px;">Use this 6-digit verification code to ${actionLabel}. This code expires in <strong>${OTP_EXPIRY_MINUTES} minutes</strong>.</p>
          <div style="background: #112A24; color: #FFFFFF; font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; text-align: center; padding: 18px 16px; border-radius: 8px; margin-bottom: 18px;">
            ${otp}
          </div>
          <p style="font-size: 13px; color: #5F6E69; margin: 0;">If you did not request this code, you can safely ignore this email. Never share your OTP with anyone.</p>
        </div>
      `,
      textContent: `Your CampusBite College Canteen OTP is ${otp}. Use it within ${OTP_EXPIRY_MINUTES} minutes to ${actionLabel}.`,
    };

    const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoApiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(brevoPayload),
    });

    if (!brevoRes.ok) {
      const errText = await brevoRes.text();
      console.error("Brevo API error:", brevoRes.status, errText);
      await supabaseAdmin.from("otp_verifications").delete().eq("id", insertedOtp.id);
      throw new HttpError(
        502,
        "Failed to deliver OTP email via Brevo. Verify BREVO_API_KEY and verified sender email."
      );
    }

    return res.json({
      ok: true,
      masked_email: maskEmail(email),
      cooldown_seconds: RESEND_COOLDOWN_SECONDS,
      expires_in_seconds: OTP_EXPIRY_MINUTES * 60,
    });
  })
);

router.post(
  "/verify-otp",
  asyncRoute(async (req, res) => {
    const email = normalizeEmail(req.body?.email ?? "");
    const otp = String(req.body?.otp ?? "").trim();
    const purpose = String(req.body?.purpose ?? "");

    if (!isValidEmail(email)) {
      throw new HttpError(400, "Invalid email address.");
    }
    if (!/^\d{6}$/.test(otp)) {
      throw new HttpError(400, "Please enter a valid 6-digit numeric OTP.");
    }
    if (purpose !== "register" && purpose !== "login") {
      throw new HttpError(400, "Invalid verification purpose.");
    }

    const otpPepper = process.env.OTP_PEPPER || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const { supabaseAdmin, supabaseAnon } = getSupabaseClients();

    const { data: otpRecord, error: fetchErr } = await supabaseAdmin
      .from("otp_verifications")
      .select("*")
      .ilike("email", email)
      .eq("purpose", purpose)
      .eq("is_invalidated", false)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fetchErr) {
      throw new HttpError(500, "Unable to verify OTP record.");
    }
    if (!otpRecord) {
      throw new HttpError(400, "No active verification code found. Please request a new OTP.");
    }

    if (new Date(otpRecord.expires_at).getTime() < Date.now()) {
      await supabaseAdmin
        .from("otp_verifications")
        .update({ is_invalidated: true })
        .eq("id", otpRecord.id);
      throw new HttpError(400, "This OTP has expired after 5 minutes. Please request a new code.");
    }

    if (otpRecord.attempts >= otpRecord.max_attempts) {
      await supabaseAdmin
        .from("otp_verifications")
        .update({ is_invalidated: true })
        .eq("id", otpRecord.id);
      throw new HttpError(429, "Maximum OTP verification attempts exceeded. Request a new code.");
    }

    const expectedHash = hashOtp(email, purpose, otp, otpPepper);
    if (!timingSafeEqualHex(expectedHash, otpRecord.otp_hash)) {
      const nextAttempts = otpRecord.attempts + 1;
      const reachedLimit = nextAttempts >= otpRecord.max_attempts;
      await supabaseAdmin
        .from("otp_verifications")
        .update({
          attempts: nextAttempts,
          is_invalidated: reachedLimit,
        })
        .eq("id", otpRecord.id);

      const remaining = Math.max(0, otpRecord.max_attempts - nextAttempts);
      throw new HttpError(
        400,
        remaining > 0
          ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
          : "Invalid OTP. Maximum attempts reached; please request a new code."
      );
    }

    const { data: consumedRows, error: consumeErr } = await supabaseAdmin
      .from("otp_verifications")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", otpRecord.id)
      .is("consumed_at", null)
      .eq("is_invalidated", false)
      .select("id");

    if (consumeErr || !consumedRows || consumedRows.length === 0) {
      throw new HttpError(409, "This OTP has already been used. Request a new code if needed.");
    }

    const { data: authUserId } = await supabaseAdmin.rpc("get_auth_user_id_by_email", {
      p_email: email,
    });

    let userId = authUserId ?? null;

    if (!userId) {
      if (purpose !== "register") {
        throw new HttpError(404, "No verified account found for this email. Please register first.");
      }

      const regRole = otpRecord.intended_role;
      if (regRole !== "student" && regRole !== "teacher") {
        throw new HttpError(403, "Invalid registration role.");
      }

      const { data: createdUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        email_confirm: true,
        app_metadata: {
          intended_role: regRole,
          otp_verified: true,
        },
      });

      if (createErr || !createdUser?.user) {
        throw new HttpError(500, "Failed to provision verified authentication account.");
      }
      userId = createdUser.user.id;
    } else if (purpose === "register") {
      const { data: existingProfile } = await supabaseAdmin
        .from("profiles")
        .select("profile_completed")
        .eq("id", userId)
        .maybeSingle();

      if (existingProfile?.profile_completed) {
        throw new HttpError(409, "An account with this email already exists. Please sign in.");
      }

      const regRole = otpRecord.intended_role;
      if (regRole !== "student" && regRole !== "teacher") {
        throw new HttpError(403, "Invalid registration role.");
      }

      await supabaseAdmin.auth.admin.updateUserById(userId, {
        email_confirm: true,
        app_metadata: {
          intended_role: regRole,
          otp_verified: true,
        },
      });
    }

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();

    if (profile && !profile.is_active) {
      throw new HttpError(403, "Your account has been disabled. Contact the canteen administrator.");
    }

    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      throw new HttpError(500, "Failed to establish authenticated session.");
    }

    const { data: sessionData, error: verifyLinkErr } = await supabaseAnon.auth.verifyOtp({
      token_hash: linkData.properties.hashed_token,
      type: "magiclink",
    });

    if (verifyLinkErr || !sessionData?.session) {
      throw new HttpError(500, "Failed to exchange verified session token.");
    }

    return res.json({
      ok: true,
      session: {
        access_token: sessionData.session.access_token,
        refresh_token: sessionData.session.refresh_token,
        expires_in: sessionData.session.expires_in,
        token_type: sessionData.session.token_type,
      },
      user: sessionData.user,
      profile: profile ?? null,
      needs_profile_completion: !profile || !profile.profile_completed,
      intended_role: profile?.role ?? otpRecord.intended_role,
    });
  })
);

router.post(
  "/login-password",
  asyncRoute(async (req, res) => {
    const email = normalizeEmail(req.body?.email ?? "");
    const password = String(req.body?.password ?? "");

    if (!isValidEmail(email)) {
      throw new HttpError(400, "Please enter a valid email address.");
    }
    if (!password) {
      throw new HttpError(400, "Please enter your password.");
    }

    const { supabaseAdmin, supabaseAnon } = getSupabaseClients();

    const { data: existingProfile, error: profLookupErr } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .ilike("email", email)
      .maybeSingle();

    if (profLookupErr) {
      throw new HttpError(500, "Unable to verify account status.");
    }
    if (!existingProfile || !existingProfile.profile_completed) {
      throw new HttpError(404, "No completed account found for this email. Please register first.");
    }
    if (!existingProfile.is_active) {
      throw new HttpError(403, "This account has been disabled by the canteen administrator.");
    }

    const { data: signInData, error: signInErr } = await supabaseAnon.auth.signInWithPassword({
      email,
      password,
    });

    if (signInErr || !signInData?.session) {
      throw new HttpError(
        401,
        "Invalid email or password. If you have not set a password yet, sign in using the Email OTP tab."
      );
    }

    return res.json({
      ok: true,
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        expires_in: signInData.session.expires_in,
        token_type: signInData.session.token_type,
      },
      user: signInData.user,
      profile: existingProfile,
      needs_profile_completion: false,
      intended_role: existingProfile.role,
    });
  })
);

export default router;
