import { isSupabaseConfigured } from "./config.js";
import { getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
import { createOtpController } from "./otp.js";
import {
  clearFormErrors,
  initSharedShell,
  isValidEmailFormat,
  isValidPhoneFormat,
  setFieldError,
  showToast,
} from "./utils.js";

/**
 * Maps an authenticated profile's role to its authoritative home dashboard.
 */
export function getDashboardUrlForRole(role) {
  if (role === "admin") return "admin-dashboard.html";
  if (role === "teacher") return "teacher-dashboard.html";
  return "student-dashboard.html";
}

/**
 * Fetches current Supabase session + authoritative profile row.
 */
export async function getCurrentSessionProfile() {
  if (!isSupabaseConfigured()) {
    return { session: null, user: null, profile: null };
  }

  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    return { session: null, user: null, profile: null };
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", session.user.id)
    .maybeSingle();

  if (error) {
    console.error("Profile fetch error:", error);
    return { session, user: session.user, profile: null };
  }

  return { session, user: session.user, profile: profile || null };
}

/**
 * Route guard for protected application pages.
 * Redirects unauthenticated, incomplete, disabled, or unauthorized-role users.
 */
export async function requireAuthenticatedProfile(allowedRoles = []) {
  if (!isSupabaseConfigured()) {
    showToast("Configuration Needed", "Configure Supabase inside js/config.js first.", "warning");
    return null;
  }

  const { session, user, profile } = await getCurrentSessionProfile();

  if (!session || !user) {
    window.location.replace("login.html");
    return null;
  }

  if (!profile || !profile.profile_completed) {
    window.location.replace("register.html?complete=1");
    return null;
  }

  if (!profile.is_active) {
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    window.location.replace("login.html?disabled=1");
    return null;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(profile.role)) {
    window.location.replace(getDashboardUrlForRole(profile.role));
    return null;
  }

  return { session, user, profile };
}

export async function logoutCurrentUser() {
  try {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseClient();
      await supabase.auth.signOut();
    }
  } catch (err) {
    console.error("Sign out error:", err);
  } finally {
    window.location.replace("login.html");
  }
}

/* ============================================================================
   Login & Registration Page Controller (runs only on login.html / register.html)
   ============================================================================ */
function showAuthError(message) {
  const banner = document.getElementById("auth-error-alert");
  const textEl = document.getElementById("auth-error-text");
  if (!banner || !textEl) return;
  if (!message) {
    banner.hidden = true;
    textEl.textContent = "";
  } else {
    textEl.textContent = message;
    banner.hidden = false;
  }
}

async function initAuthPages() {
  const isLoginPage = Boolean(document.getElementById("login-email-form"));
  const isRegisterPage = Boolean(document.getElementById("register-email-form"));
  if (!isLoginPage && !isRegisterPage) return;

  initSharedShell();

  const params = new URLSearchParams(window.location.search);
  if (params.get("disabled") === "1") {
    showAuthError("Your account has been disabled by the canteen administrator.");
  }

  // Redirect authenticated completed users straight to their portal
  if (isSupabaseConfigured()) {
    const { session, user, profile } = await getCurrentSessionProfile();
    if (session && user && profile?.profile_completed && profile.is_active) {
      window.location.replace(getDashboardUrlForRole(profile.role));
      return;
    }

    // If user verified OTP on register.html but refreshed before completing profile
    if (isRegisterPage && session && user && (!profile || !profile.profile_completed)) {
      const intendedRole = user.app_metadata?.intended_role === "teacher" ? "teacher" : "student";
      enterProfileStep(intendedRole, user.email);
      return;
    }
  }

  let activePurpose = isLoginPage ? "login" : "register";
  let selectedRole = params.get("role") === "teacher" ? "teacher" : "student";
  let pendingEmail = "";

  const otpCtrl = createOtpController({
    boxesContainer: document.getElementById("otp-boxes-container"),
    expiryEl: document.getElementById("otp-expiry-timer"),
    resendBtn: document.getElementById("resend-otp-btn"),
    cooldownEl: document.getElementById("resend-cooldown-timer"),
    onClearError: () => {
      const errEl = document.getElementById("otp-code-error");
      if (errEl) errEl.textContent = "";
      showAuthError("");
    },
  });

  // Role switcher (Register page only — strictly Student / Teacher)
  const roleSwitcher = document.getElementById("role-switcher");
  const tabStudent = document.getElementById("tab-student");
  const tabTeacher = document.getElementById("tab-teacher");
  const registerEmailInput = document.getElementById("register-email");

  function updateRegisterRoleTabs(role) {
    selectedRole = role === "teacher" ? "teacher" : "student";
    tabStudent?.setAttribute("aria-selected", String(selectedRole === "student"));
    tabTeacher?.setAttribute("aria-selected", String(selectedRole === "teacher"));
    if (registerEmailInput) {
      registerEmailInput.placeholder =
        selectedRole === "teacher" ? "faculty@college.edu…" : "student@college.edu…";
    }
  }

  if (isRegisterPage) {
    updateRegisterRoleTabs(selectedRole);
    tabStudent?.addEventListener("click", () => updateRegisterRoleTabs("student"));
    tabTeacher?.addEventListener("click", () => updateRegisterRoleTabs("teacher"));
  }

  // Step 1: Send OTP
  const emailForm = document.getElementById(isLoginPage ? "login-email-form" : "register-email-form");
  const emailInput = document.getElementById(isLoginPage ? "login-email" : "register-email");
  const sendOtpBtn = document.getElementById(isLoginPage ? "send-login-otp-btn" : "send-register-otp-btn");
  const otpForm = document.getElementById(isLoginPage ? "login-otp-form" : "register-otp-form");

  emailForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("");
    clearFormErrors(emailForm);

    const email = String(emailInput?.value || "").trim().toLowerCase();
    if (!isValidEmailFormat(email)) {
      setFieldError(emailInput, "Please enter a valid email address.");
      emailInput?.focus();
      return;
    }

    sendOtpBtn.disabled = true;
    try {
      const result = await otpCtrl.sendOtp({
        email,
        purpose: activePurpose,
        role: isRegisterPage ? selectedRole : null,
      });

      pendingEmail = email;
      const targetEmailEl = document.getElementById("otp-target-email");
      if (targetEmailEl) targetEmailEl.textContent = result.masked_email || email;

      emailForm.hidden = true;
      if (roleSwitcher) roleSwitcher.hidden = true;
      otpForm.hidden = false;

      otpCtrl.clearInputs();
      otpCtrl.startTimers(result.expires_in_seconds || 300, result.cooldown_seconds || 45);
      showToast("OTP Sent", "Check your email inbox for the 6-digit verification code.", "success");
    } catch (err) {
      showAuthError(err.message || "Could not send OTP.");
    } finally {
      sendOtpBtn.disabled = false;
    }
  });

  // Resend OTP button
  const resendBtn = document.getElementById("resend-otp-btn");
  resendBtn?.addEventListener("click", async () => {
    if (!pendingEmail) return;
    showAuthError("");
    resendBtn.disabled = true;
    try {
      const result = await otpCtrl.sendOtp({
        email: pendingEmail,
        purpose: activePurpose,
        role: isRegisterPage ? selectedRole : null,
      });
      otpCtrl.clearInputs();
      otpCtrl.startTimers(result.expires_in_seconds || 300, result.cooldown_seconds || 45);
      showToast("New OTP Sent", "A fresh verification code has been sent to your email.", "success");
    } catch (err) {
      showAuthError(err.message || "Unable to resend OTP.");
      if (err.payload?.retry_after_seconds) {
        otpCtrl.startTimers(300, err.payload.retry_after_seconds);
      } else {
        resendBtn.disabled = false;
      }
    }
  });

  // Change Email button
  document.getElementById("change-email-btn")?.addEventListener("click", () => {
    otpCtrl.stopTimers();
    otpForm.hidden = true;
    emailForm.hidden = false;
    if (roleSwitcher) roleSwitcher.hidden = false;
    showAuthError("");
  });

  // Step 2: Verify OTP
  const verifyBtn = document.getElementById(isLoginPage ? "verify-login-otp-btn" : "verify-register-otp-btn");
  otpForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("");
    const otpCode = otpCtrl.getCode();
    const errEl = document.getElementById("otp-code-error");

    if (!/^\d{6}$/.test(otpCode)) {
      if (errEl) errEl.textContent = "Enter all 6 numeric digits from your email.";
      document.getElementById("otp-digit-0")?.focus();
      return;
    }

    verifyBtn.disabled = true;
    try {
      const data = await otpCtrl.verifyOtp({
        email: pendingEmail,
        otp: otpCode,
        purpose: activePurpose,
      });

      const supabase = getSupabaseClient();
      const { error: setSessionErr } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });

      if (setSessionErr) {
        throw new Error("Verified OTP, but failed to store login session.");
      }

      otpCtrl.stopTimers();

      if (data.needs_profile_completion) {
        if (isLoginPage) {
          window.location.replace("register.html?complete=1");
          return;
        }
        enterProfileStep(data.intended_role || selectedRole, pendingEmail);
        showToast("Email Verified", "Complete your profile to enter the dashboard.", "success");
      } else {
        const dest = getDashboardUrlForRole(data.profile.role);
        showToast("Welcome Back", "Redirecting to your dashboard…", "success");
        window.location.replace(dest);
      }
    } catch (err) {
      if (errEl) errEl.textContent = err.message || "Invalid or expired OTP.";
      showAuthError(err.message || "Verification failed.");
    } finally {
      verifyBtn.disabled = false;
    }
  });

  // Step 3: Profile Completion Form (Register Page)
  const profileForm = document.getElementById("profile-completion-form");
  function enterProfileStep(role, email) {
    selectedRole = role === "teacher" ? "teacher" : "student";
    if (emailForm) emailForm.hidden = true;
    if (otpForm) otpForm.hidden = true;
    if (roleSwitcher) roleSwitcher.hidden = true;
    if (!profileForm) return;

    profileForm.hidden = false;
    const roleLabel = document.getElementById("verified-role-label");
    if (roleLabel) roleLabel.textContent = selectedRole === "teacher" ? "Teacher" : "Student";

    const verifiedEmailEl = document.getElementById("profile-verified-email");
    if (verifiedEmailEl) verifiedEmailEl.value = email || "";

    const studentGroup = document.getElementById("student-fields-group");
    const teacherGroup = document.getElementById("teacher-fields-group");
    if (studentGroup) studentGroup.hidden = selectedRole !== "student";
    if (teacherGroup) teacherGroup.hidden = selectedRole !== "teacher";

    // Manage required attributes cleanly so browser constraint checks don't block hidden role fields
    studentGroup?.querySelectorAll("input, select").forEach((el) => {
      el.required = selectedRole === "student";
    });
    const teacherIdInput = document.getElementById("teacher-id");
    if (teacherIdInput) teacherIdInput.required = selectedRole === "teacher";

    document.getElementById("profile-full-name")?.focus();
  }

  profileForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("");
    clearFormErrors(profileForm);

    const fullNameInput = document.getElementById("profile-full-name");
    const phoneInput = document.getElementById("profile-phone");
    const fullName = String(fullNameInput?.value || "").trim();
    const phone = String(phoneInput?.value || "").trim();

    let hasError = false;
    if (fullName.length < 2) {
      setFieldError(fullNameInput, "Full name must be at least 2 characters.");
      hasError = true;
    }
    if (!isValidPhoneFormat(phone)) {
      setFieldError(phoneInput, "Enter a valid phone number.");
      hasError = true;
    }

    const payload = { full_name: fullName, phone };

    if (selectedRole === "student") {
      const rollEl = document.getElementById("student-roll-number");
      const courseEl = document.getElementById("student-course");
      const divEl = document.getElementById("student-division");
      const semEl = document.getElementById("student-semester");

      if (String(rollEl.value).trim().length < 2) {
        setFieldError(rollEl, "Roll number is required.");
        hasError = true;
      }
      if (!String(courseEl.value).trim()) {
        setFieldError(courseEl, "Course is required.");
        hasError = true;
      }
      if (!String(divEl.value).trim()) {
        setFieldError(divEl, "Division is required.");
        hasError = true;
      }
      if (!String(semEl.value).trim()) {
        setFieldError(semEl, "Semester is required.");
        hasError = true;
      }

      payload.roll_number = String(rollEl.value).trim();
      payload.course = String(courseEl.value).trim();
      payload.division = String(divEl.value).trim();
      payload.semester = String(semEl.value).trim();
    } else {
      const teacherIdEl = document.getElementById("teacher-id");
      const deliveryEl = document.getElementById("teacher-delivery-location");

      if (String(teacherIdEl.value).trim().length < 2) {
        setFieldError(teacherIdEl, "Teacher ID is required.");
        hasError = true;
      }

      payload.teacher_id = String(teacherIdEl.value).trim();
      payload.delivery_location = String(deliveryEl.value).trim();
    }

    if (hasError) return;

    const saveBtn = document.getElementById("complete-profile-btn");
    saveBtn.disabled = true;
    try {
      const res = await invokeEdgeFunction("complete-profile", payload, true);
      showToast("Registration Complete", "Redirecting to your dashboard…", "success");
      window.location.replace(getDashboardUrlForRole(res.profile.role));
    } catch (err) {
      showAuthError(err.message || "Could not save profile.");
      if (err.message?.toLowerCase().includes("roll number")) {
        setFieldError(document.getElementById("student-roll-number"), err.message);
      } else if (err.message?.toLowerCase().includes("teacher id")) {
        setFieldError(document.getElementById("teacher-id"), err.message);
      }
    } finally {
      saveBtn.disabled = false;
    }
  });
}

initAuthPages();
