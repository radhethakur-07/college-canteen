import { getSupabaseClient } from "./supabase.js";
import { getDashboardUrlForRole, logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import { loadAndSyncCart } from "./cart.js";
import {
  cloneTemplate,
  formatCurrency,
  formatDateTime,
  formatPickupSlot,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  initSharedShell,
  renderIcons,
  showToast,
} from "./utils.js";

const PENDING_STATUSES = new Set([
  "ORDER_PLACED",
  "ORDER_ACCEPTED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "OUT_FOR_DELIVERY",
]);
const COMPLETED_STATUSES = new Set(["COLLECTED", "DELIVERED"]);

async function initOrderHistoryPage() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher"]);
  if (!auth) return;

  const { user, profile } = auth;
  const menuUrl = getDashboardUrlForRole(profile.role);

  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "bottom-menu-link", "history-browse-link"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.href = menuUrl;
  });

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);
  await loadAndSyncCart(user.id);

  const listEl = document.getElementById("history-list");
  const emptyEl = document.getElementById("history-empty-state");
  const searchInput = document.getElementById("history-search-input");
  const filterTabs = Array.from(document.querySelectorAll(".filter-tab"));

  let orders = [];
  let activeFilter = "all";

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("user_id", user.id)
      .not("order_status", "in", "(AWAITING_PAYMENT,PAYMENT_FAILED)")
      .order("created_at", { ascending: false });

    if (error) throw error;
    orders = data || [];
  } catch (err) {
    console.error("Order history fetch error:", err);
    showToast("Load Error", "Unable to load your order history.", "error");
  }

  function renderHistory() {
    const q = String(searchInput?.value || "").trim().toLowerCase();

    const filtered = orders.filter((order) => {
      if (activeFilter === "pending" && !PENDING_STATUSES.has(order.order_status)) return false;
      if (activeFilter === "completed" && !COMPLETED_STATUSES.has(order.order_status)) return false;
      if (activeFilter === "cancelled" && order.order_status !== "CANCELLED") return false;

      if (q) {
        const itemsText = (order.order_items || []).map((i) => i.food_name_snapshot).join(" ");
        const hay = `${order.token_number || ""} ${order.id} ${itemsText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.replaceChildren();
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    const frag = document.createDocumentFragment();

    for (const order of filtered) {
      const card = cloneTemplate("tpl-history-order");
      const orderMeta = getOrderStatusMeta(order.order_status);
      const payMeta = getPaymentStatusMeta(order.payment_status);

      card.querySelector("[data-slot='token']").textContent = order.token_number || "PENDING";
      card.querySelector("[data-slot='date']").textContent = formatDateTime(order.placed_at || order.created_at);
      card.querySelector("[data-slot='order-id']").textContent = `Order #${String(order.id || "").slice(0, 8).toUpperCase()}`;

      const payEl = card.querySelector("[data-slot='payment-status']");
      payEl.className = `badge ${payMeta.badge}`;
      payEl.textContent = `Pay: ${payMeta.label}`;

      const statusEl = card.querySelector("[data-slot='order-status']");
      statusEl.className = `badge ${orderMeta.badge}`;
      statusEl.textContent = orderMeta.label;

      const itemsSummary = (order.order_items || [])
        .map((i) => `${i.food_name_snapshot} x${i.quantity}`)
        .join(", ");
      card.querySelector("[data-slot='items-summary']").textContent = itemsSummary || "Order items";

      card.querySelector("[data-slot='payment-method']").textContent =
        order.payment_method === "RAZORPAY" ? "Razorpay Online" : "Cash";
      card.querySelector("[data-slot='txn-id']").textContent = order.transaction_id || "N/A";
      const scheduleWrap = card.querySelector("[data-slot='schedule-wrap']");
      const scheduleEl = card.querySelector("[data-slot='schedule']");
      if (order.pickup_slot && scheduleWrap && scheduleEl) {
        scheduleEl.textContent = formatPickupSlot(order.pickup_slot);
        scheduleWrap.hidden = false;
      }
      card.querySelector("[data-slot='total']").textContent = formatCurrency(order.total_amount);

      card.querySelector("[data-slot='track-link']").href = `order-tracking.html?order_id=${encodeURIComponent(
        order.id
      )}`;
      card.querySelector("[data-slot='receipt-link']").href = `receipt.html?order_id=${encodeURIComponent(
        order.id
      )}`;

      frag.appendChild(card);
    }

    listEl.replaceChildren(frag);
    renderIcons(listEl);
  }

  filterTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      activeFilter = tab.dataset.filter || "all";
      filterTabs.forEach((t) => t.setAttribute("aria-pressed", String(t === tab)));
      renderHistory();
    });
  });

  searchInput?.addEventListener("input", renderHistory);
  renderHistory();
}

initOrderHistoryPage();
