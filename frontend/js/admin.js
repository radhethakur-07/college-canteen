import { logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import { initSharedShell } from "./utils.js";

/**
 * Shared guard & chrome setup for all admin-*.html pages.
 * Strictly blocks students, teachers, or unauthenticated visitors.
 */
export async function initAdminPageShell() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["admin"]);
  if (!auth) return null;

  const badgeEl = document.getElementById("admin-identity-badge");
  if (badgeEl) {
    badgeEl.textContent = auth.profile.full_name || "Administrator";
  }

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  return auth;
}
