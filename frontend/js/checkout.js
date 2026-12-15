import { invokeEdgeFunction } from "./supabase.js";
import { getDashboardUrlForRole, requireAuthenticatedProfile } from "./auth.js";
import { calculateCartSubtotal, clearUserCart, loadAndSyncCart } from "./cart.js";
import { launchRazorpayCheckout } from "./razorpay.js";
import {
  PICKUP_TIME_SLOTS,
  clearFormErrors,
  cloneTemplate,
  formatCurrency,
  formatPickupSlot,
  generateIdempotencyKey,
  initSharedShell,
  isValidPickupSlot,
  populatePickupSlotSelect,
  renderIcons,
  setFieldError,
  showToast,
} from "./utils.js";

function showCheckoutError(msg) {
  const banner = document.getElementById("checkout-error-banner");
  const textEl = document.getElementById("checkout-error-text");
  if (!banner || !textEl) return;
  if (!msg) {
    banner.hidden = true;
    textEl.textContent = "";
  } else {
    textEl.textContent = msg;
    banner.hidden = false;
  }
}

async function initCheckoutPage() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher"]);
  if (!auth) return;

  const { user, profile } = auth;
  const menuUrl = getDashboardUrlForRole(profile.role);

  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "checkout-menu-link"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.href = menuUrl;
  });

  const checkoutLayout = document.getElementById("checkout-layout");
  const emptyState = document.getElementById("checkout-empty-state");
  const itemsListEl = document.getElementById("checkout-items-list");
  const subtotalEl = document.getElementById("checkout-subtotal");
  const totalEl = document.getElementById("checkout-total");

  const cartItems = await loadAndSyncCart(user.id);
  if (!cartItems || cartItems.length === 0) {
    checkoutLayout.hidden = true;
    emptyState.hidden = false;
    return;
  }

  checkoutLayout.hidden = false;
  emptyState.hidden = true;

  // Populate summary
  const frag = document.createDocumentFragment();
  let hasUnavailable = false;
  for (const item of cartItems) {
    if (!item.is_available) hasUnavailable = true;
    const row = cloneTemplate("tpl-checkout-item");
    row.querySelector("[data-slot='name']").textContent = item.name;
    row.querySelector("[data-slot='qty']").textContent = String(item.quantity);
    row.querySelector("[data-slot='subtotal']").textContent = formatCurrency(
      Number(item.price) * Number(item.quantity)
    );
    frag.appendChild(row);
  }
  itemsListEl.replaceChildren(frag);

  const subtotal = calculateCartSubtotal(cartItems);
  subtotalEl.textContent = formatCurrency(subtotal);
  totalEl.textContent = formatCurrency(subtotal);

  if (hasUnavailable) {
    showCheckoutError("One or more items in your cart are sold out. Please update your cart first.");
    document.getElementById("place-order-btn").disabled = true;
  }

  // Role-specific checkout setup
  const isTeacher = profile.role === "teacher";
  const studentBox = document.getElementById("student-pickup-box");
  const teacherBox = document.getElementById("teacher-delivery-box");
  const deliveryInput = document.getElementById("checkout-delivery-location");
  const pickupSelectEl = document.getElementById("checkout-pickup-slot");
  const codTitle = document.getElementById("cod-option-title");
  const codDesc = document.getElementById("cod-option-desc");

  if (isTeacher) {
    studentBox?.remove();
    teacherBox.hidden = false;
    if (deliveryInput) {
      deliveryInput.required = true;
      if (profile.delivery_location) {
        deliveryInput.value = profile.delivery_location;
      }
    }
    codTitle.textContent = "Cash on Delivery (COD)";
    codDesc.textContent =
      "Place your delivery order now. Canteen staff will collect cash upon reaching your campus location.";

    document.querySelectorAll(".preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (deliveryInput) {
          deliveryInput.value = chip.dataset.location || "";
          setFieldError(deliveryInput, "");
        }
      });
    });
  } else {
    teacherBox?.remove();
    studentBox.hidden = false;
    codTitle.textContent = "Cash at Counter";
    codDesc.textContent =
      "Place your order now and receive your token. Pay cash when collecting at the canteen counter.";

    const slotsGridEl = document.getElementById("pickup-slots-grid");
    const slotPreviewEl = document.getElementById("selected-slot-preview");
    const slotSummaryEl = document.getElementById("pickup-slot-summary");
    const periodTabs = Array.from(document.querySelectorAll(".schedule-period-tab"));
    let activePeriod = "morning";

    populatePickupSlotSelect(
      pickupSelectEl,
      "Select pickup time slot (6:00 AM \u2013 8:00 PM)\u2026",
      ""
    );

    const syncSlotSelectionUi = (slotValue) => {
      const valid = isValidPickupSlot(slotValue);
      if (slotPreviewEl) {
        slotPreviewEl.textContent = valid ? formatPickupSlot(slotValue) : "Not selected yet";
      }
      if (slotSummaryEl) {
        slotSummaryEl.classList.toggle("is-selected", valid);
      }
      slotsGridEl?.querySelectorAll(".pickup-slot-btn").forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.slotValue === slotValue));
      });
    };

    const renderPeriodSlots = () => {
      if (!slotsGridEl) return;
      const frag = document.createDocumentFragment();
      const selectedVal = pickupSelectEl?.value || "";
      for (const slot of PICKUP_TIME_SLOTS.filter((s) => s.period === activePeriod)) {
        const clone = cloneTemplate("tpl-pickup-slot-btn");
        const btn = clone.querySelector(".pickup-slot-btn");
        btn.dataset.slotValue = slot.value;
        btn.setAttribute("aria-pressed", String(selectedVal === slot.value));
        btn.querySelector("[data-slot='label']").textContent = slot.label;
        btn.addEventListener("click", () => {
          if (pickupSelectEl) {
            pickupSelectEl.value = slot.value;
            setFieldError(pickupSelectEl, "");
          }
          syncSlotSelectionUi(slot.value);
        });
        frag.appendChild(clone);
      }
      slotsGridEl.replaceChildren(frag);
    };

    periodTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        activePeriod = tab.dataset.period || "morning";
        periodTabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
        renderPeriodSlots();
      });
    });

    pickupSelectEl?.addEventListener("change", () => {
      const val = String(pickupSelectEl.value || "");
      setFieldError(pickupSelectEl, "");
      const matched = PICKUP_TIME_SLOTS.find((s) => s.value === val);
      if (matched && matched.period !== activePeriod) {
        activePeriod = matched.period;
        periodTabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.period === activePeriod)));
        renderPeriodSlots();
      }
      syncSlotSelectionUi(val);
    });

    renderPeriodSlots();
    syncSlotSelectionUi("");
  }

  // Dynamic submit button label by payment method
  const form = document.getElementById("checkout-form");
  const placeBtn = document.getElementById("place-order-btn");
  const placeBtnLabel = document.getElementById("place-order-btn-label");

  function syncPayButtonLabel() {
    const method = form.querySelector("input[name='payment_method']:checked")?.value || "RAZORPAY";
    if (method === "RAZORPAY") {
      placeBtnLabel.textContent = `Pay ${formatCurrency(subtotal)} via Razorpay`;
    } else {
      placeBtnLabel.textContent = isTeacher
        ? `Place Delivery Order (${formatCurrency(subtotal)} COD)`
        : `Place Order (${formatCurrency(subtotal)} Cash at Counter)`;
    }
  }

  form.querySelectorAll("input[name='payment_method']").forEach((radio) => {
    radio.addEventListener("change", syncPayButtonLabel);
  });
  syncPayButtonLabel();

  // Stable idempotency key prevents double submission while allowing fresh retries after failed Razorpay
  let idempotencyKey = generateIdempotencyKey();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (hasUnavailable) return;

    showCheckoutError("");
    clearFormErrors(form);

    const paymentMethod =
      form.querySelector("input[name='payment_method']:checked")?.value || "RAZORPAY";
    const specialInstructions = String(
      document.getElementById("special-instructions")?.value || ""
    ).trim();

    let deliveryLocation = null;
    let pickupSlot = null;
    let saveLocation = false;

    if (isTeacher) {
      deliveryLocation = String(deliveryInput?.value || "").trim();
      if (deliveryLocation.length < 2) {
        setFieldError(deliveryInput, "Please enter your classroom, cabin, or staffroom for delivery.");
        deliveryInput?.focus();
        return;
      }
      saveLocation = Boolean(document.getElementById("save-default-location-checkbox")?.checked);
    } else {
      pickupSlot = String(pickupSelectEl?.value || "").trim();
      if (!isValidPickupSlot(pickupSlot)) {
        setFieldError(pickupSelectEl, "Please select a pickup time slot between 6:00 AM and 8:00 PM.");
        showToast("Pickup Slot Required", "Choose your preferred 6:00 AM to 8:00 PM pickup slot.", "warning");
        pickupSelectEl?.focus();
        return;
      }
    }

    placeBtn.disabled = true;
    placeBtnLabel.textContent =
      paymentMethod === "RAZORPAY" ? "Initiating Razorpay\u2026" : "Placing Order\u2026";

    try {
      const payload = {
        payment_method: paymentMethod,
        idempotency_key: idempotencyKey,
        special_instructions: specialInstructions,
        delivery_location: deliveryLocation,
        pickup_slot: pickupSlot,
        save_delivery_location: saveLocation,
        items: cartItems.map((i) => ({
          food_item_id: i.food_item_id,
          quantity: i.quantity,
        })),
      };

      const created = await invokeEdgeFunction("create-order", payload, true);

      if (paymentMethod === "COD") {
        await clearUserCart(user.id);
        showToast("Order Placed", `Token ${created.order.token_number} generated.`, "success");
        window.location.replace(`receipt.html?order_id=${encodeURIComponent(created.order.id)}`);
        return;
      }

      if (!created.razorpay?.order_id || !created.razorpay?.key_id) {
        throw new Error("Server did not return Razorpay checkout session.");
      }

      placeBtnLabel.textContent = "Awaiting Razorpay Payment…";
      const verified = await launchRazorpayCheckout(created.razorpay);

      await clearUserCart(user.id);
      showToast(
        "Payment Verified",
        `Order confirmed! Token ${verified.order.token_number} issued.`,
        "success"
      );
      window.location.replace(`receipt.html?order_id=${encodeURIComponent(verified.order.id)}`);
    } catch (err) {
      // Rotate idempotency key so a cancelled/failed Razorpay attempt lets the user retry cleanly
      idempotencyKey = generateIdempotencyKey();
      showCheckoutError(err.message || "Could not complete checkout.");
      showToast("Checkout Notice", err.message || "Please try again.", "error");
      placeBtn.disabled = false;
      syncPayButtonLabel();
    }
  });

  renderIcons(document);
}

initCheckoutPage();
