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

async function initTeacherDashboard() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["teacher"]);
  if (!auth) return;

  let { user, profile } = auth;
  const supabase = getSupabaseClient();
  const quickInput = document.getElementById("quick-delivery-input");

  function renderProfileHeader(p) {
    const titleEl = document.getElementById("welcome-title");
    const metaEl = document.getElementById("teacher-meta-text");
    if (titleEl) titleEl.textContent = `Welcome, ${p.full_name}`;
    if (metaEl) {
      const locText = p.delivery_location ? p.delivery_location : "Set delivery room below";
      metaEl.textContent = `Teacher ID: ${p.teacher_id} \u2022 Location: ${locText}`;
    }
    if (quickInput) quickInput.value = p.delivery_location || "";
  }

  renderProfileHeader(profile);

  initProfileDropdown({
    fullName: profile.full_name,
    roleLabel: `Faculty • ${profile.teacher_id || "Delivery Mode"}`,
    onOpenProfile: () => openProfileModal(),
    onLogout: logoutCurrentUser,
  });

  document.querySelectorAll("[data-quick-loc]").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (quickInput) {
        quickInput.value = chip.getAttribute("data-quick-loc") || "";
        quickInput.focus();
      }
    });
  });

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);

  // Quick Delivery Location Bar
  const quickForm = document.getElementById("quick-delivery-form");
  const quickBtn = document.getElementById("save-quick-delivery-btn");
  quickForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const loc = String(quickInput?.value || "").trim();
    if (loc.length < 2) {
      showToast("Location Required", "Enter a classroom, cabin, or staffroom.", "warning");
      quickInput?.focus();
      return;
    }

    quickBtn.disabled = true;
    try {
      const { data: updated, error } = await supabase
        .from("profiles")
        .update({ delivery_location: loc })
        .eq("id", user.id)
        .select("*")
        .single();

      if (error) throw error;
      profile = updated;
      renderProfileHeader(profile);
      showToast("Location Saved", `Deliveries will arrive at ${loc}.`, "success");
    } catch (err) {
      showToast("Update Failed", err.message || "Could not save delivery location.", "error");
    } finally {
      quickBtn.disabled = false;
    }
  });

  // Profile Modal
  const dialog = document.getElementById("profile-dialog");
  const profileForm = document.getElementById("profile-edit-form");

  function openProfileModal() {
    if (!dialog) return;
    clearFormErrors(profileForm);
    document.getElementById("edit-full-name").value = profile.full_name || "";
    document.getElementById("edit-phone").value = profile.phone || "";
    document.getElementById("edit-teacher-id").value = profile.teacher_id || "";
    document.getElementById("edit-email").value = profile.email || "";
    document.getElementById("edit-delivery-location").value = profile.delivery_location || "";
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
    const locEl = document.getElementById("edit-delivery-location");

    const fullName = String(nameEl.value || "").trim();
    const phone = String(phoneEl.value || "").trim();
    const deliveryLocation = String(locEl.value || "").trim();

    let invalid = false;
    if (fullName.length < 2) {
      setFieldError(nameEl, "Full name is required.");
      invalid = true;
    }
    if (!isValidPhoneFormat(phone)) {
      setFieldError(phoneEl, "Enter a valid phone number.");
      invalid = true;
    }
    if (invalid) return;

    const saveBtn = document.getElementById("save-profile-btn");
    saveBtn.disabled = true;
    try {
      const { data: updated, error } = await supabase
        .from("profiles")
        .update({
          full_name: fullName,
          phone,
          delivery_location: deliveryLocation || null,
        })
        .eq("id", user.id)
        .select("*")
        .single();

      if (error) throw error;
      profile = updated;
      renderProfileHeader(profile);
      dialog?.close();
      showToast("Profile Updated", "Your faculty details were saved.", "success");
    } catch (err) {
      showToast("Update Failed", err.message || "Could not update profile.", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });

  await Promise.all([loadAndSyncCart(user.id), initMenuCatalog(user.id)]);
}

initTeacherDashboard();
