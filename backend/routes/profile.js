import { Router } from "express";
import { asyncRoute, getSupabaseClients, HttpError, requireAuthUser } from "../lib/supabaseAdmin.js";
import { normalizeEmail } from "../lib/security.js";

const router = Router();

/**
 * Re-establishes a fresh Supabase Auth session after password changes so the
 * browser holds an unrevoked JWT & refresh token for subsequent API calls.
 */
async function issueFreshPasswordSession(supabaseAdmin, supabaseAnon, email, password) {
  const { data: signInData, error: signInErr } = await supabaseAnon.auth.signInWithPassword({
    email,
    password,
  });

  if (!signInErr && signInData?.session) {
    return {
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        expires_in: signInData.session.expires_in,
        token_type: signInData.session.token_type,
      },
      user: signInData.user,
    };
  }

  const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });

  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new HttpError(500, "Failed to issue refreshed session after saving password.");
  }

  const { data: verifiedData, error: verifyErr } = await supabaseAnon.auth.verifyOtp({
    token_hash: linkData.properties.hashed_token,
    type: "magiclink",
  });

  if (verifyErr || !verifiedData?.session) {
    throw new HttpError(500, "Failed to exchange refreshed login session.");
  }

  return {
    session: {
      access_token: verifiedData.session.access_token,
      refresh_token: verifiedData.session.refresh_token,
      expires_in: verifiedData.session.expires_in,
      token_type: verifiedData.session.token_type,
    },
    user: verifiedData.user,
  };
}

router.post(
  "/complete-profile",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin, supabaseAnon } = getSupabaseClients();
    const { user, profile: existingProfile } = await requireAuthUser(req, supabaseAdmin);

    if (existingProfile?.profile_completed) {
      return res.json({
        ok: true,
        profile: existingProfile,
        already_completed: true,
      });
    }

    // Role is derived strictly from server-assigned app_metadata (never client payload)
    const serverRole = String(user.app_metadata?.intended_role ?? "");
    if (serverRole !== "student" && serverRole !== "teacher") {
      throw new HttpError(403, "Invalid or unauthorized registration role.");
    }

    const fullName = String(req.body?.full_name ?? "").trim();
    const phone = String(req.body?.phone ?? "").trim();
    const password = String(req.body?.password ?? "");
    const verifiedEmail = normalizeEmail(user.email ?? "");

    if (fullName.length < 2 || fullName.length > 120) {
      throw new HttpError(400, "Please enter your full name (at least 2 characters).");
    }
    if (!/^[+\d\s()-]{8,20}$/.test(phone)) {
      throw new HttpError(400, "Please enter a valid phone number.");
    }
    if (password.length < 8 || password.length > 128) {
      throw new HttpError(400, "Please create a password with at least 8 characters.");
    }

    let profileInsert = {
      id: user.id,
      role: serverRole,
      full_name: fullName,
      email: verifiedEmail,
      phone,
      profile_completed: true,
      is_active: true,
    };

    if (serverRole === "student") {
      const rollNumber = String(req.body?.roll_number ?? "").trim().toUpperCase();
      const course = String(req.body?.course ?? "").trim();
      const division = String(req.body?.division ?? "").trim().toUpperCase();
      const semester = String(req.body?.semester ?? "").trim();

      if (rollNumber.length < 2) {
        throw new HttpError(400, "Roll number is required.");
      }
      if (!course || !division || !semester) {
        throw new HttpError(400, "Course, Division, and Semester are all required.");
      }

      const { data: dupRoll } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .ilike("roll_number", rollNumber)
        .neq("id", user.id)
        .maybeSingle();

      if (dupRoll) {
        throw new HttpError(409, "This Roll Number is already registered to another student.");
      }

      profileInsert = {
        ...profileInsert,
        roll_number: rollNumber,
        course,
        division,
        semester,
        teacher_id: null,
        delivery_location: null,
      };
    } else {
      const teacherId = String(req.body?.teacher_id ?? "").trim().toUpperCase();
      const deliveryLocation = String(req.body?.delivery_location ?? "").trim();

      if (teacherId.length < 2) {
        throw new HttpError(400, "Teacher ID is required.");
      }

      const { data: dupTeacher } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .ilike("teacher_id", teacherId)
        .neq("id", user.id)
        .maybeSingle();

      if (dupTeacher) {
        throw new HttpError(409, "This Teacher ID is already registered to another faculty member.");
      }

      profileInsert = {
        ...profileInsert,
        teacher_id: teacherId,
        delivery_location: deliveryLocation || null,
        roll_number: null,
        course: null,
        division: null,
        semester: null,
      };
    }

    // Set the verified user's password and lock role inside Supabase Auth BEFORE marking profile complete
    const { error: authUpdateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      password,
      email_confirm: true,
      app_metadata: {
        role: serverRole,
        intended_role: serverRole,
        otp_verified: true,
        has_password: true,
      },
    });

    if (authUpdateErr) {
      console.error("complete-profile auth password update error:", authUpdateErr);
      throw new HttpError(500, "Failed to save account password.");
    }

    const { data: savedProfile, error: upsertErr } = await supabaseAdmin
      .from("profiles")
      .upsert(profileInsert, { onConflict: "id" })
      .select("*")
      .single();

    if (upsertErr) {
      if (upsertErr.code === "23505") {
        const msg = upsertErr.message.includes("roll_number")
          ? "This Roll Number is already registered."
          : upsertErr.message.includes("teacher_id")
          ? "This Teacher ID is already registered."
          : "This email is already registered.";
        throw new HttpError(409, msg);
      }
      console.error("complete-profile upsert error:", upsertErr);
      throw new HttpError(500, "Failed to save profile information.");
    }

    await supabaseAdmin
      .from("carts")
      .upsert({ user_id: user.id }, { onConflict: "user_id" });

    // Changing password via updateUserById revokes existing GoTrue sessions; issue a fresh session now
    const freshAuth = await issueFreshPasswordSession(
      supabaseAdmin,
      supabaseAnon,
      verifiedEmail,
      password
    );

    return res.json({
      ok: true,
      profile: savedProfile,
      session: freshAuth.session,
      user: freshAuth.user,
    });
  })
);

router.post(
  "/set-password",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin, supabaseAnon } = getSupabaseClients();
    const { user, profile } = await requireAuthUser(req, supabaseAdmin);

    const password = String(req.body?.password ?? "");
    if (password.length < 8 || password.length > 128) {
      throw new HttpError(400, "Password must be at least 8 characters long.");
    }

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      password,
      app_metadata: {
        ...(user.app_metadata || {}),
        role: profile?.role || user.app_metadata?.role,
        has_password: true,
      },
    });

    if (updateErr) {
      throw new HttpError(500, "Failed to update account password.");
    }

    const email = normalizeEmail(profile?.email || user.email || "");
    const freshAuth = email
      ? await issueFreshPasswordSession(supabaseAdmin, supabaseAnon, email, password)
      : null;

    return res.json({
      ok: true,
      session: freshAuth?.session ?? null,
      user: freshAuth?.user ?? null,
    });
  })
);

export default router;
