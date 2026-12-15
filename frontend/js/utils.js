import { APP_CONFIG, isSupabaseConfigured } from "./config.js";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: APP_CONFIG.CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const timeFormatter = new Intl.DateTimeFormat("en-IN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatCurrency(amount) {
  const num = Number(amount || 0);
  return currencyFormatter.format(Number.isFinite(num) ? num : 0);
}

export function formatDate(iso) {
  if (!iso) return "—";
  return dateFormatter.format(new Date(iso));
}

export function formatTime(iso) {
  if (!iso) return "—";
  return timeFormatter.format(new Date(iso));
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  return dateTimeFormatter.format(new Date(iso));
}

/**
 * Clones a <template> by ID without writing any HTML strings in JS.
 */
export function cloneTemplate(templateId) {
  const tpl = document.getElementById(templateId);
  if (!tpl || !("content" in tpl)) {
    throw new Error(`Missing HTML template element with id "${templateId}"`);
  }
  return tpl.content.cloneNode(true);
}

/**
 * Sets textContent safely on a matching [data-slot="..."] node inside a root fragment/element.
 */
export function setSlotText(root, slotName, text) {
  const el = root.querySelector(`[data-slot="${slotName}"]`);
  if (el) el.textContent = text ?? "";
  return el;
}

/**
 * Refreshes Lucide icons inside a root element.
 */
export function renderIcons(root = document) {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons({ root });
  }
}

/**
 * Displays an accessible toast using the HTML <template id="tpl-toast">.
 */
export function showToast(title, message = "", variant = "info", durationMs = 4500) {
  const region = document.getElementById("toast-region");
  if (!region) return;

  let fragment;
  const tpl = document.getElementById("tpl-toast");
  if (tpl && "content" in tpl) {
    fragment = tpl.content.cloneNode(true);
    const toastEl = fragment.querySelector(".toast");
    toastEl.classList.add(`toast--${variant}`);
    setSlotText(toastEl, "title", title);
    const msgEl = setSlotText(toastEl, "message", message);
    if (msgEl && !message) msgEl.hidden = true;

    const closeBtn = toastEl.querySelector("[data-action='close-toast']");
    const removeToast = () => toastEl.remove();
    if (closeBtn) closeBtn.addEventListener("click", removeToast);
    region.appendChild(fragment);
    renderIcons(toastEl);
    if (durationMs > 0) {
      window.setTimeout(removeToast, durationMs);
    }
  }
}

/**
 * Opens the shared accessible confirmation <dialog id="confirm-dialog">.
 */
export function confirmAction({
  title = "Confirm Action",
  message = "Are you sure you want to proceed?",
  confirmLabel = "Confirm",
  danger = false,
} = {}) {
  const dialog = document.getElementById("confirm-dialog");
  if (!dialog || typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  }

  const titleEl = dialog.querySelector("[data-slot='dialog-title']");
  const bodyEl = dialog.querySelector("[data-slot='dialog-message']");
  const confirmBtn = dialog.querySelector("[data-action='dialog-confirm']");
  const cancelBtn = dialog.querySelector("[data-action='dialog-cancel']");
  const closeBtn = dialog.querySelector("[data-action='dialog-close']");

  if (titleEl) titleEl.textContent = title;
  if (bodyEl) bodyEl.textContent = message;
  if (confirmBtn) {
    confirmBtn.textContent = confirmLabel;
    confirmBtn.classList.toggle("btn-danger", danger);
    confirmBtn.classList.toggle("btn-primary", !danger);
  }

  return new Promise((resolve) => {
    const cleanup = (result) => {
      dialog.removeEventListener("cancel", onCancel);
      confirmBtn?.removeEventListener("click", onConfirm);
      cancelBtn?.removeEventListener("click", onCancel);
      closeBtn?.removeEventListener("click", onCancel);
      if (dialog.open) dialog.close();
      resolve(result);
    };

    const onConfirm = () => cleanup(true);
    const onCancel = (e) => {
      e?.preventDefault?.();
      cleanup(false);
    };

    dialog.addEventListener("cancel", onCancel);
    confirmBtn?.addEventListener("click", onConfirm);
    cancelBtn?.addEventListener("click", onCancel);
    closeBtn?.addEventListener("click", onCancel);
    dialog.showModal();
  });
}

/**
 * Form field error display helper.
 */
export function setFieldError(inputEl, message = "") {
  if (!inputEl) return;
  const field = inputEl.closest(".field") || inputEl.parentElement;
  const errEl = field ? field.querySelector(".field-error") : null;
  if (message) {
    inputEl.setAttribute("aria-invalid", "true");
    if (errEl) errEl.textContent = message;
  } else {
    inputEl.removeAttribute("aria-invalid");
    if (errEl) errEl.textContent = "";
  }
}

export function clearFormErrors(formEl) {
  if (!formEl) return;
  formEl.querySelectorAll("[aria-invalid='true']").forEach((el) => {
    el.removeAttribute("aria-invalid");
  });
  formEl.querySelectorAll(".field-error").forEach((el) => {
    el.textContent = "";
  });
}

export function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || "").trim());
}

export function isValidPhoneFormat(phone) {
  return /^[+\d\s()-]{8,20}$/.test(String(phone || "").trim());
}

/**
 * Formats an order status enum code into human-friendly label and semantic badge class.
 */
export function getOrderStatusMeta(status) {
  const map = {
    AWAITING_PAYMENT: { label: "Awaiting Payment", badge: "badge-warning" },
    PAYMENT_FAILED: { label: "Payment Failed", badge: "badge-danger" },
    ORDER_PLACED: { label: "Order Placed", badge: "badge-info" },
    ORDER_ACCEPTED: { label: "Order Accepted", badge: "badge-info" },
    PREPARING: { label: "Preparing", badge: "badge-warning" },
    READY_FOR_PICKUP: { label: "Ready for Pickup", badge: "badge-success" },
    OUT_FOR_DELIVERY: { label: "Out for Delivery", badge: "badge-accent" },
    COLLECTED: { label: "Collected", badge: "badge-success" },
    DELIVERED: { label: "Delivered", badge: "badge-success" },
    CANCELLED: { label: "Cancelled", badge: "badge-danger" },
  };
  return map[status] || { label: status || "Unknown", badge: "badge-neutral" };
}

export function getPaymentStatusMeta(status) {
  const map = {
    PENDING: { label: "Pending", badge: "badge-warning" },
    PAID: { label: "Paid", badge: "badge-success" },
    FAILED: { label: "Failed", badge: "badge-danger" },
    CANCELLED: { label: "Cancelled", badge: "badge-danger" },
    REFUNDED: { label: "Refunded", badge: "badge-info" },
  };
  return map[status] || { label: status || "Unknown", badge: "badge-neutral" };
}

/**
 * Sets up shared mobile navigation drawer & unconfigured Supabase notice banner.
 */
export function initSharedShell() {
  const toggle = document.getElementById("mobile-menu-toggle");
  const drawer = document.getElementById("mobile-drawer");

  if (toggle && drawer) {
    toggle.addEventListener("click", () => {
      const nextExpanded = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(nextExpanded));
      drawer.hidden = !nextExpanded;
    });

    drawer.querySelectorAll("a, button").forEach((el) => {
      el.addEventListener("click", () => {
        toggle.setAttribute("aria-expanded", "false");
        drawer.hidden = true;
      });
    });
  }

  const configBanner = document.getElementById("config-warning-banner");
  if (configBanner) {
    configBanner.hidden = isSupabaseConfigured();
  }

  renderIcons(document);
}

/**
 * Helper to generate safe UUID idempotency keys.
 */
export function generateIdempotencyKey() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Initializes header profile dropdown menu with accessible keyboard & outside-click support.
 */
export function initProfileDropdown({ fullName = "Account", roleLabel = "Member", onOpenProfile = null, onLogout = null } = {}) {
  const wrap = document.getElementById("profile-menu-wrap");
  const trigger = document.getElementById("profile-dropdown-trigger");
  const panel = document.getElementById("profile-dropdown-panel");
  if (!wrap || !trigger || !panel) return;

  const initials = String(fullName || "A")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "U";

  const avatarEl = document.getElementById("profile-avatar-initials");
  const triggerNameEl = document.getElementById("profile-trigger-name");
  const dropNameEl = document.getElementById("profile-dropdown-name");
  const dropRoleEl = document.getElementById("profile-dropdown-role");

  if (avatarEl) avatarEl.textContent = initials;
  if (triggerNameEl) triggerNameEl.textContent = fullName.split(" ")[0] || fullName;
  if (dropNameEl) dropNameEl.textContent = fullName;
  if (dropRoleEl) dropRoleEl.textContent = roleLabel;

  const closeMenu = () => {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = panel.hidden;
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) closeMenu();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      closeMenu();
      trigger.focus();
    }
  });

  const openProfAction = document.getElementById("dropdown-profile-btn");
  if (openProfAction) {
    openProfAction.addEventListener("click", () => {
      closeMenu();
      onOpenProfile?.();
    });
  }

  const logoutAction = document.getElementById("dropdown-logout-btn");
  if (logoutAction) {
    logoutAction.addEventListener("click", () => {
      closeMenu();
      onLogout?.();
    });
  }
}

/**
 * Attaches accessible show/hide toggling to password field eye buttons.
 */
export function wirePasswordToggles(root = document) {
  root.querySelectorAll(".password-toggle-btn, [data-toggle-password]").forEach((btn) => {
    if (btn.dataset.bound === "true") return;
    btn.dataset.bound = "true";
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.togglePassword || btn.getAttribute("data-target");
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      btn.setAttribute("aria-pressed", String(show));
      const existingIcon = btn.querySelector("svg, [data-lucide]");
      if (existingIcon) {
        const nextIcon = document.createElement("i");
        nextIcon.setAttribute("data-lucide", show ? "eye-off" : "eye");
        nextIcon.setAttribute("aria-hidden", "true");
        existingIcon.replaceWith(nextIcon);
        renderIcons(btn);
      }
    });
  });
}

/**
 * Binds an optional set/change password form inside customer profile modals.
 */
export function bindProfilePasswordForm(onSavePassword) {
  const form = document.getElementById("profile-password-form");
  const pwInput = document.getElementById("profile-new-password");
  const confirmInput = document.getElementById("profile-confirm-password");
  const saveBtn = document.getElementById("save-password-btn");
  if (!form || !pwInput || !confirmInput || !saveBtn) return;

  wirePasswordToggles(form);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearFormErrors(form);

    const password = String(pwInput.value || "");
    const confirm = String(confirmInput.value || "");
    if (password.length < 8) {
      setFieldError(pwInput, "Password must be at least 8 characters.");
      pwInput.focus();
      return;
    }
    if (password !== confirm) {
      setFieldError(confirmInput, "Passwords do not match.");
      confirmInput.focus();
      return;
    }

    saveBtn.disabled = true;
    try {
      await onSavePassword(password);
      form.reset();
      showToast("Password Saved", "You can now sign in with Email & Password.", "success");
    } catch (err) {
      showToast("Password Update Failed", err.message || "Could not update password.", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });
}

function formatHalfHourBoundary(totalMinutes) {
  const h24 = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const meridiem = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    short24: `${String(h24).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    label12: `${h12}:${String(m).padStart(2, "0")} ${meridiem}`,
  };
}

export const PICKUP_PERIODS = [
  { key: "morning", label: "Morning", rangeLabel: "6:00 AM - 12:00 PM" },
  { key: "afternoon", label: "Afternoon", rangeLabel: "12:00 PM - 4:00 PM" },
  { key: "evening", label: "Evening", rangeLabel: "4:00 PM - 8:00 PM" },
];

export const PICKUP_TIME_SLOTS = Array.from({ length: 28 }, (_, idx) => {
  const startMin = 6 * 60 + idx * 30;
  const endMin = startMin + 30;
  const start = formatHalfHourBoundary(startMin);
  const end = formatHalfHourBoundary(endMin);
  const period = startMin < 12 * 60 ? "morning" : startMin < 16 * 60 ? "afternoon" : "evening";
  return {
    value: `${start.short24}-${end.short24}`,
    label: `${start.label12} \u2013 ${end.label12}`,
    period,
    startMinutes: startMin,
  };
});

const PICKUP_SLOT_MAP = new Map(PICKUP_TIME_SLOTS.map((slot) => [slot.value, slot]));

export function isValidPickupSlot(slotValue) {
  return PICKUP_SLOT_MAP.has(String(slotValue || "").trim());
}

export function formatPickupSlot(slotValue) {
  const key = String(slotValue || "").trim();
  if (!key) return "\u2014";
  return PICKUP_SLOT_MAP.get(key)?.label || key;
}

/**
 * Populates a <select> with grouped 6:00 AM - 8:00 PM counter pickup windows.
 */
export function populatePickupSlotSelect(
  selectEl,
  placeholderText = "Select pickup slot (6:00 AM \u2013 8:00 PM)",
  placeholderValue = ""
) {
  if (!selectEl) return;
  const frag = document.createDocumentFragment();
  if (placeholderText) {
    const firstOpt = document.createElement("option");
    firstOpt.value = placeholderValue;
    firstOpt.textContent = placeholderText;
    frag.appendChild(firstOpt);
  }
  for (const period of PICKUP_PERIODS) {
    const group = document.createElement("optgroup");
    group.label = `${period.label} (${period.rangeLabel})`;
    for (const slot of PICKUP_TIME_SLOTS.filter((s) => s.period === period.key)) {
      const opt = document.createElement("option");
      opt.value = slot.value;
      opt.textContent = slot.label;
      group.appendChild(opt);
    }
    frag.appendChild(group);
  }
  selectEl.replaceChildren(frag);
}

