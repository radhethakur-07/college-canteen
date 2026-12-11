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
  wirePasswordToggles,
} from "./utils.js";

/**
 * Maps an authenticated profile's role to its authoritative home dashboard.
 */
export function getDashboardUrlForRole(role) {
  if (role === "admin") return "admin-dashboard.html";
  if (role === "teacher") return "teacher-dashboard.html";
  return "student-dashboard.html";
}

export function clearBrowserSupabaseStorage() {
  for (const store of [window.localStorage, window.sessionStorage]) {
    if (!store) continue;
    const toRemove = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && ((k.startsWith("sb-") && k.includes("auth-token")) || k.includes("supabase.auth.token"))) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => store.removeItem(k));
  }
}

async function persistAuthSession(sessionPayload, errorMessage) {
  if (!sessionPayload?.access_token || !sessionPayload?.refresh_token) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.setSession({
    access_token: sessionPayload.access_token,
    refresh_token: sessionPayload.refresh_token,
  });
  if (error) {
    throw new Error(errorMessage || "Failed to initialize authenticated login session.");
  }
  return data?.session ?? null;
}

/**
 * Fetches current Supabase session + authoritative profile row after validating
 * that the token is still active on Supabase Auth (prevents revoked/stale sessions).
 */
export async function getCurrentSessionProfile() {
  if (!isSupabaseConfigured()) {
    return { session: null, user: null, profile: null };
  }

  const supabase = getSupabaseClient();
  const {
    data: { session: cachedSession },
  } = await supabase.auth.getSession();

  if (!cachedSession?.user || !cachedSession?.access_token) {
    return { session: null, user: null, profile: null };
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) {
    const status = Number(userErr?.status || 0);
    const msg = String(userErr?.message || "").toLowerCase();
    const isRevokedOrInvalid =
      status === 401 ||
      status === 403 ||
      msg.includes("session") ||
      msg.includes("jwt") ||
      msg.includes("token") ||
      msg.includes("unauthorized") ||
      !userData?.user;
    if (isRevokedOrInvalid) {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        // Ignore cleanup failure
      }
      clearBrowserSupabaseStorage();
      return { session: null, user: null, profile: null };
    }
  }

  const {
    data: { session: activeSession },
  } = await supabase.auth.getSession();
  const verifiedUser = userData?.user || activeSession?.user || cachedSession.user;
  const currentSession = activeSession || cachedSession;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", verifiedUser.id)
    .maybeSingle();

  if (error) {
    console.error("Profile fetch error:", error);
    return { session: currentSession, user: verifiedUser, profile: null };
  }

  return { session: currentSession, user: verifiedUser, profile: profile || null };
}

/**
 * Route guard for protected application pages.
 * Redirects unauthenticated, incomplete, disabled, or unauthorized-role users.
 */
export async function requireAuthenticatedProfile(allowedRoles = []) {
  if (!isSupabaseConfigured()) {
    showToast("Configuration Needed", "Configure Supabase inside frontend/js/config.js first.", "warning");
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
      await supabase.auth.signOut({ scope: "local" });
    }
  } catch (err) {
    console.error("Sign out error:", err);
  } finally {
    clearBrowserSupabaseStorage();
    window.location.replace("login.html?logged_out=1");
  }
}

/* ============================================================================
   Login & Registration Page Controller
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
  const isLoginPage = Boolean(document.getElementById("login-password-form"));
  const isRegisterPage = Boolean(document.getElementById("register-email-form"));
  if (!isLoginPage && !isRegisterPage) return;

  initSharedShell();
  wirePasswordToggles();

  const params = new URLSearchParams(window.location.search);
  if (params.get("logged_out") === "1") {
    try {
      if (isSupabaseConfigured()) {
        await getSupabaseClient().auth.signOut({ scope: "local" });
      }
    } catch {
      // Non-blocking cleanup
    }
    clearBrowserSupabaseStorage();
    window.history.replaceState({}, "", window.location.pathname);
  }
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

  // --------------------------------------------------------------------------
  // Login Page: Password vs Email OTP Mode Switching
  // --------------------------------------------------------------------------
  const loginPasswordForm = document.getElementById("login-password-form");
  const emailForm = document.getElementById(isLoginPage ? "login-email-form" : "register-email-form");
  const emailInput = document.getElementById(isLoginPage ? "login-email" : "register-email");
  const otpForm = document.getElementById(isLoginPage ? "login-otp-form" : "register-otp-form");

  if (isLoginPage) {
    const tabPassword = document.getElementById("tab-login-password");
    const tabOtp = document.getElementById("tab-login-otp");
    const switchToOtpBtn = document.getElementById("switch-to-otp-link");

    function setLoginMode(mode) {
      showAuthError("");
      otpCtrl.stopTimers();
      const useOtp = mode === "otp";
      tabPassword?.setAttribute("aria-selected", String(!useOtp));
      tabOtp?.setAttribute("aria-selected", String(useOtp));
      if (loginPasswordForm) loginPasswordForm.hidden = useOtp;
      if (emailForm) emailForm.hidden = !useOtp;
      if (otpForm) otpForm.hidden = true;
    }

    setLoginMode(params.get("mode") === "otp" ? "otp" : "password");

    tabPassword?.addEventListener("click", () => setLoginMode("password"));
    tabOtp?.addEventListener("click", () => setLoginMode("otp"));
    switchToOtpBtn?.addEventListener("click", () => {
      const typedEmail = String(document.getElementById("login-password-email")?.value || "").trim();
      setLoginMode("otp");
      if (typedEmail && emailInput) emailInput.value = typedEmail;
      emailInput?.focus();
    });

    loginPasswordForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      showAuthError("");
      clearFormErrors(loginPasswordForm);

      const pwdEmailEl = document.getElementById("login-password-email");
      const pwdInputEl = document.getElementById("login-password-input");
      const submitBtn = document.getElementById("login-password-submit-btn");

      const email = String(pwdEmailEl?.value || "").trim().toLowerCase();
      const password = String(pwdInputEl?.value || "");

      let invalid = false;
      if (!isValidEmailFormat(email)) {
        setFieldError(pwdEmailEl, "Please enter a valid email address.");
        invalid = true;
      }
      if (!password) {
        setFieldError(pwdInputEl, "Please enter your password.");
        invalid = true;
      }
      if (invalid) return;

      submitBtn.disabled = true;
      try {
        const data = await invokeEdgeFunction("login-password", { email, password }, false);
        await persistAuthSession(data.session, "Verified credentials, but failed to store login session.");

        showToast("Welcome Back", "Signed in successfully.", "success");
        window.location.replace(getDashboardUrlForRole(data.profile.role));
      } catch (err) {
        showAuthError(err.message || "Invalid email or password.");
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  // --------------------------------------------------------------------------
  // Register Page Role Switcher (Student / Teacher ONLY)
  // --------------------------------------------------------------------------
  const roleSwitcher = document.getElementById("role-switcher");
  const tabStudent = document.getElementById("tab-student");
  const tabTeacher = document.getElementById("tab-teacher");

  function updateRegisterRoleTabs(role) {
    selectedRole = role === "teacher" ? "teacher" : "student";
    tabStudent?.setAttribute("aria-selected", String(selectedRole === "student"));
    tabTeacher?.setAttribute("aria-selected", String(selectedRole === "teacher"));
    if (emailInput && isRegisterPage) {
      emailInput.placeholder =
        selectedRole === "teacher" ? "faculty@college.edu…" : "student@college.edu…";
    }
  }

  if (isRegisterPage) {
    updateRegisterRoleTabs(selectedRole);
    tabStudent?.addEventListener("click", () => updateRegisterRoleTabs("student"));
    tabTeacher?.addEventListener("click", () => updateRegisterRoleTabs("teacher"));
  }

  // --------------------------------------------------------------------------
  // OTP Flow (Mandatory for Registration, Optional Tab for Login)
  // --------------------------------------------------------------------------
  const sendOtpBtn = document.getElementById(isLoginPage ? "send-login-otp-btn" : "send-register-otp-btn");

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

  document.getElementById("change-email-btn")?.addEventListener("click", () => {
    otpCtrl.stopTimers();
    otpForm.hidden = true;
    emailForm.hidden = false;
    if (roleSwitcher) roleSwitcher.hidden = false;
    showAuthError("");
  });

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

      await persistAuthSession(data.session, "Verified OTP, but failed to store login session.");

      otpCtrl.stopTimers();

      if (data.needs_profile_completion) {
        if (isLoginPage) {
          window.location.replace("register.html?complete=1");
          return;
        }
        enterProfileStep(data.intended_role || selectedRole, pendingEmail);
        showToast("Email Verified", "Complete your profile & set a password to finish.", "success");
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

  // --------------------------------------------------------------------------
  // Step 3: Profile & Password Completion (Register Page)
  // --------------------------------------------------------------------------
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
    const passwordInput = document.getElementById("profile-password");
    const confirmInput = document.getElementById("profile-confirm-password");

    const fullName = String(fullNameInput?.value || "").trim();
    const phone = String(phoneInput?.value || "").trim();
    const password = String(passwordInput?.value || "");
    const confirmPassword = String(confirmInput?.value || "");

    let hasError = false;
    if (fullName.length < 2) {
      setFieldError(fullNameInput, "Full name must be at least 2 characters.");
      hasError = true;
    }
    if (!isValidPhoneFormat(phone)) {
      setFieldError(phoneInput, "Enter a valid phone number.");
      hasError = true;
    }
    if (password.length < 8) {
      setFieldError(passwordInput, "Password must be at least 8 characters.");
      hasError = true;
    }
    if (confirmPassword !== password) {
      setFieldError(confirmInput, "Passwords do not match.");
      hasError = true;
    }

    const payload = { full_name: fullName, phone, password };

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
      if (res.session?.access_token && res.session?.refresh_token) {
        await persistAuthSession(
          res.session,
          "Account created, but could not refresh your login session. Please sign in."
        );
      }
      showToast("Account Created", "Redirecting to your dashboard…", "success");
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
