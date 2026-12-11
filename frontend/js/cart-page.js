import { APP_CONFIG } from "./config.js";
import { getDashboardUrlForRole, logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import {
  calculateCartSubtotal,
  clearUserCart,
  getCartTotalQuantity,
  loadAndSyncCart,
  setCartItemQuantity,
} from "./cart.js";
import {
  cloneTemplate,
  confirmAction,
  formatCurrency,
  initSharedShell,
  renderIcons,
  showToast,
} from "./utils.js";

async function initCartPage() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher"]);
  if (!auth) return;

  const { user, profile } = auth;
  const menuUrl = getDashboardUrlForRole(profile.role);

  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "bottom-menu-link", "continue-shopping-link", "empty-browse-link"].forEach(
    (id) => {
      const el = document.getElementById(id);
      if (el) el.href = menuUrl;
    }
  );

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);

  const fulfillmentEl = document.getElementById("summary-fulfillment");
  if (fulfillmentEl) {
    fulfillmentEl.textContent =
      profile.role === "teacher" ? "Desk Delivery (20 mins)" : "Counter Token Pickup";
  }

  const cartLayout = document.getElementById("cart-layout");
  const emptyState = document.getElementById("cart-empty-state");
  const clearBtn = document.getElementById("clear-cart-btn");
  const unavailableBanner = document.getElementById("cart-unavailable-banner");
  const itemsListEl = document.getElementById("cart-items-list");
  const itemCountEl = document.getElementById("summary-item-count");
  const subtotalEl = document.getElementById("summary-subtotal");
  const totalEl = document.getElementById("summary-total");
  const checkoutBtn = document.getElementById("proceed-checkout-btn");

  let cartItems = await loadAndSyncCart(user.id);

  function renderCart() {
    if (!cartItems || cartItems.length === 0) {
      cartLayout.hidden = true;
      clearBtn.hidden = true;
      unavailableBanner.hidden = true;
      emptyState.hidden = false;
      itemsListEl.replaceChildren();
      return;
    }

    emptyState.hidden = true;
    cartLayout.hidden = false;
    clearBtn.hidden = false;

    const frag = document.createDocumentFragment();
    let hasUnavailable = false;

    for (const item of cartItems) {
      if (!item.is_available) hasUnavailable = true;
      const rowFrag = cloneTemplate("tpl-cart-item");
      const img = rowFrag.querySelector("[data-slot='image']");
      const nameLink = rowFrag.querySelector("[data-slot='name-link']");
      const nameEl = rowFrag.querySelector("[data-slot='name']");
      const unitEl = rowFrag.querySelector("[data-slot='unit-price']");
      const statusBadge = rowFrag.querySelector("[data-slot='status-badge']");
      const qtyEl = rowFrag.querySelector("[data-slot='qty']");
      const subtotalItemEl = rowFrag.querySelector("[data-slot='subtotal']");
      const decBtn = rowFrag.querySelector("[data-action='dec']");
      const incBtn = rowFrag.querySelector("[data-action='inc']");
      const removeBtn = rowFrag.querySelector("[data-action='remove']");

      if (img) {
        img.src = item.image_url || "assets/images/food-placeholder.svg";
        img.alt = item.name;
      }
      if (nameLink) nameLink.href = `food-details.html?id=${encodeURIComponent(item.food_item_id)}`;
      if (nameEl) nameEl.textContent = item.name;
      if (unitEl) unitEl.textContent = formatCurrency(item.price);
      if (qtyEl) qtyEl.textContent = String(item.quantity);
      if (subtotalItemEl) {
        subtotalItemEl.textContent = formatCurrency(Number(item.price) * Number(item.quantity));
      }

      if (statusBadge) {
        statusBadge.textContent = item.is_available ? "Available" : "Sold Out";
        statusBadge.classList.add(item.is_available ? "badge-success" : "badge-danger");
      }

      decBtn?.addEventListener("click", async () => {
        cartItems = await setCartItemQuantity(user.id, item.food_item_id, item.quantity - 1);
        renderCart();
      });

      incBtn?.addEventListener("click", async () => {
        if (item.quantity >= APP_CONFIG.MAX_ITEM_QTY) {
          showToast("Maximum Limit", `Max ${APP_CONFIG.MAX_ITEM_QTY} per item.`, "warning");
          return;
        }
        cartItems = await setCartItemQuantity(user.id, item.food_item_id, item.quantity + 1);
        renderCart();
      });

      removeBtn?.addEventListener("click", async () => {
        cartItems = await setCartItemQuantity(user.id, item.food_item_id, 0);
        renderCart();
        showToast("Item Removed", `${item.name} removed from cart.`, "info", 2200);
      });

      frag.appendChild(rowFrag);
    }

    itemsListEl.replaceChildren(frag);
    renderIcons(itemsListEl);

    const totalQty = getCartTotalQuantity(cartItems);
    const subtotal = calculateCartSubtotal(cartItems);
    if (itemCountEl) itemCountEl.textContent = String(totalQty);
    if (subtotalEl) subtotalEl.textContent = formatCurrency(subtotal);
    if (totalEl) totalEl.textContent = formatCurrency(subtotal);

    unavailableBanner.hidden = !hasUnavailable;
    if (checkoutBtn) {
      checkoutBtn.classList.toggle("disabled", hasUnavailable);
      checkoutBtn.setAttribute("aria-disabled", String(hasUnavailable));
      if (hasUnavailable) {
        checkoutBtn.addEventListener("click", preventBlockedCheckout);
      } else {
        checkoutBtn.removeEventListener("click", preventBlockedCheckout);
      }
    }
  }

  function preventBlockedCheckout(e) {
    e.preventDefault();
    showToast("Remove Sold Out Items", "Please remove unavailable items before checkout.", "error");
  }

  clearBtn?.addEventListener("click", async () => {
    const confirmed = await confirmAction({
      title: "Clear Entire Cart?",
      message: "All selected food items will be removed from your cart.",
      confirmLabel: "Clear Cart",
      danger: true,
    });
    if (!confirmed) return;

    await clearUserCart(user.id);
    cartItems = [];
    renderCart();
    showToast("Cart Cleared", "Your cart is now empty.", "info");
  });

  renderCart();
}

initCartPage();
