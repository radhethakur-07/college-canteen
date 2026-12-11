import { getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
import { logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import { loadAndSyncCart } from "./cart.js";
import { initMenuCatalog } from "./menu.js";
import {
  bindProfilePasswordForm,
  clearFormErrors,
  initProfileDropdown,
  initSharedShell,
  isValidPhoneFormat,
  setFieldError,
  showToast,
} from "./utils.js";

async function initStudentDashboard() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student"]);
  if (!auth) return;

  let { user, profile } = auth;
  const supabase = getSupabaseClient();

  function renderProfileHeader(p) {
    const titleEl = document.getElementById("welcome-title");
    const metaEl = document.getElementById("student-meta-text");
    if (titleEl) titleEl.textContent = `Welcome, ${p.full_name}`;
    if (metaEl) {
      metaEl.textContent = `Roll No: ${p.roll_number} \u2022 ${p.course} \u2022 Div ${p.division} \u2022 ${p.semester}`;
    }
  }

  renderProfileHeader(profile);

  initProfileDropdown({
    fullName: profile.full_name,
    roleLabel: `Student • ${profile.roll_number || "Verified"}`,
    onOpenProfile: () => openProfileModal(),
    onLogout: logoutCurrentUser,
  });

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);

  // Profile Modal
  const dialog = document.getElementById("profile-dialog");
  const profileForm = document.getElementById("profile-edit-form");

  function openProfileModal() {
    if (!dialog) return;
    clearFormErrors(profileForm);
    document.getElementById("edit-full-name").value = profile.full_name || "";
    document.getElementById("edit-phone").value = profile.phone || "";
    document.getElementById("edit-roll-number").value = profile.roll_number || "";
    document.getElementById("edit-email").value = profile.email || "";
    document.getElementById("edit-course").value = profile.course || "";
    document.getElementById("edit-division").value = profile.division || "";
    document.getElementById("edit-semester").value = profile.semester || "";
    document.getElementById("edit-role").value = "Student";
    dialog.showModal();
  }

  document.getElementById("open-profile-btn")?.addEventListener("click", openProfileModal);
  document.getElementById("mobile-profile-btn")?.addEventListener("click", openProfileModal);
  document.getElementById("bottom-profile-btn")?.addEventListener("click", openProfileModal);
  document.getElementById("close-profile-dialog")?.addEventListener("click", () => dialog?.close());
  document.getElementById("cancel-profile-btn")?.addEventListener("click", () => dialog?.close());

  bindProfilePasswordForm(async (password) => {
    const res = await invokeEdgeFunction("set-password", { password }, true);
    if (res?.session?.access_token && res?.session?.refresh_token) {
      await supabase.auth.setSession({
        access_token: res.session.access_token,
        refresh_token: res.session.refresh_token,
      });
    }
  });

  profileForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearFormErrors(profileForm);

    const nameEl = document.getElementById("edit-full-name");
    const phoneEl = document.getElementById("edit-phone");
    const courseEl = document.getElementById("edit-course");
    const divEl = document.getElementById("edit-division");
    const semEl = document.getElementById("edit-semester");

    const fullName = String(nameEl.value || "").trim();
    const phone = String(phoneEl.value || "").trim();
    const course = String(courseEl.value || "").trim();
    const division = String(divEl.value || "").trim().toUpperCase();
    const semester = String(semEl.value || "").trim();

    let invalid = false;
    if (fullName.length < 2) {
      setFieldError(nameEl, "Full name is required.");
      invalid = true;
    }
    if (!isValidPhoneFormat(phone)) {
      setFieldError(phoneEl, "Enter a valid phone number.");
      invalid = true;
    }
    if (!course) {
      setFieldError(courseEl, "Course is required.");
      invalid = true;
    }
    if (!division) {
      setFieldError(divEl, "Division is required.");
      invalid = true;
    }
    if (!semester) {
      setFieldError(semEl, "Semester is required.");
      invalid = true;
    }
    if (invalid) return;

    const saveBtn = document.getElementById("save-profile-btn");
    saveBtn.disabled = true;
    try {
      const { data: updated, error } = await supabase
        .from("profiles")
        .update({ full_name: fullName, phone, course, division, semester })
        .eq("id", user.id)
        .select("*")
        .single();

      if (error) throw error;
      profile = updated;
      renderProfileHeader(profile);
      dialog?.close();
      showToast("Profile Updated", "Your student profile details were saved.", "success");
    } catch (err) {
      showToast("Update Failed", err.message || "Could not update profile.", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });

  await Promise.all([loadAndSyncCart(user.id), initMenuCatalog(user.id)]);
}

initStudentDashboard();
