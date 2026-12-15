import { getServerClockOffsetMs, getSupabaseClient } from "./supabase.js";
import { getDashboardUrlForRole, logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import { loadAndSyncCart } from "./cart.js";
import {
  cloneTemplate,
  formatCurrency,
  formatDateTime,
  formatPickupSlot,
  formatTime,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  initSharedShell,
  renderIcons,
  showToast,
} from "./utils.js";

const STUDENT_STEPS = [
  { key: "ORDER_PLACED", title: "Order Placed", desc: "Order received and queued for canteen confirmation." },
  { key: "ORDER_ACCEPTED", title: "Order Accepted", desc: "Kitchen acknowledged your order." },
  { key: "PREPARING", title: "Preparing", desc: "Chefs are preparing your items fresh." },
  { key: "READY_FOR_PICKUP", title: "Ready for Pickup", desc: "Head to the counter with your token number." },
  { key: "COLLECTED", title: "Collected", desc: "Order collected from the counter." },
];

const TEACHER_STEPS = [
  { key: "ORDER_PLACED", title: "Order Placed", desc: "Order received; 20-minute delivery timer started." },
  { key: "ORDER_ACCEPTED", title: "Order Accepted", desc: "Kitchen confirmed your faculty order." },
  { key: "PREPARING", title: "Preparing", desc: "Your food is being prepared and packed." },
  { key: "OUT_FOR_DELIVERY", title: "Out for Delivery", desc: "Canteen runner is heading to your campus location." },
  { key: "DELIVERED", title: "Delivered", desc: "Order delivered to your room." },
];

function formatMmSs(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

async function initOrderTrackingPage() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher"]);
  if (!auth) return;

  const { user, profile } = auth;
  const menuUrl = getDashboardUrlForRole(profile.role);

  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "bottom-menu-link", "tracking-browse-btn"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.href = menuUrl;
  });

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);
  await loadAndSyncCart(user.id);

  const loadingEl = document.getElementById("tracking-loading");
  const layoutEl = document.getElementById("tracking-layout");
  const emptyEl = document.getElementById("tracking-empty-state");
  const switcherEl = document.getElementById("active-orders-switcher");

  const supabase = getSupabaseClient();
  const params = new URLSearchParams(window.location.search);
  const requestedOrderId = params.get("order_id");

  const [ordersRes, clockOffsetMs] = await Promise.all([
    supabase
      .from("orders")
      .select("*, order_items(*), order_status_history(*)")
      .eq("user_id", user.id)
      .not("order_status", "in", "(AWAITING_PAYMENT,PAYMENT_FAILED)")
      .order("created_at", { ascending: false })
      .limit(15),
    getServerClockOffsetMs(),
  ]);

  loadingEl.hidden = true;
  if (ordersRes.error || !ordersRes.data || ordersRes.data.length === 0) {
    emptyEl.hidden = false;
    return;
  }

  let ordersList = ordersRes.data;
  let activeOrder =
    ordersList.find((o) => o.id === requestedOrderId) ||
    ordersList.find((o) => !["COLLECTED", "DELIVERED", "CANCELLED"].includes(o.order_status)) ||
    ordersList[0];

  let countdownInterval = null;

  function renderOrderSwitcher() {
    const recent = ordersList.slice(0, 6);
    if (recent.length <= 1) {
      switcherEl.hidden = true;
      return;
    }
    switcherEl.hidden = false;
    const frag = document.createDocumentFragment();
    for (const o of recent) {
      const clone = cloneTemplate("tpl-active-order-pill");
      const btn = clone.querySelector("button");
      btn.setAttribute("aria-pressed", String(o.id === activeOrder.id));
      btn.querySelector("[data-slot='token']").textContent = o.token_number || "—";
      btn.querySelector("[data-slot='status']").textContent = getOrderStatusMeta(o.order_status).label;
      btn.addEventListener("click", () => {
        activeOrder = o;
        renderOrderSwitcher();
        renderTrackedOrder(activeOrder);
      });
      frag.appendChild(clone);
    }
    switcherEl.replaceChildren(frag);
  }

  function renderTrackedOrder(order) {
    layoutEl.hidden = false;
    emptyEl.hidden = true;

    const isDelivery = order.order_type === "DELIVERY";
    const heroBanner = document.getElementById("tracking-hero-banner");
    heroBanner.classList.toggle("tracking-hero-banner--teacher", isDelivery);

    document.getElementById("tracking-token").textContent = order.token_number || "\u2014";
    document.getElementById("tracking-role-subline").textContent = isDelivery
      ? `Faculty Delivery \u2022 ${order.delivery_location || "Campus"}`
      : order.pickup_slot
      ? `Student Counter Pickup \u2022 ${formatPickupSlot(order.pickup_slot)}`
      : "Student Counter Pickup";

    const timerBox = document.getElementById("tracking-timer-box");
    const pickupBox = document.getElementById("tracking-pickup-badge");
    const statusBadge = document.getElementById("tracking-status-badge");
    const countdownEl = document.getElementById("tracking-countdown");
    const countdownNoteEl = document.getElementById("tracking-countdown-note");
    const progressFillEl = document.getElementById("tracking-delivery-progress-fill");

    if (countdownInterval) {
      window.clearInterval(countdownInterval);
      countdownInterval = null;
    }

    if (isDelivery) {
      timerBox.hidden = false;
      pickupBox.hidden = true;

      const tick = () => {
        progressFillEl?.classList.remove("tracking-progress-fill--delivered", "tracking-progress-fill--delayed");
        if (order.order_status === "DELIVERED" || order.delivered_at) {
          countdownEl.textContent = "DELIVERED";
          countdownNoteEl.textContent = `Delivered at ${formatTime(order.delivered_at || order.updated_at)}`;
          if (progressFillEl) {
            progressFillEl.style.width = "100%";
            progressFillEl.classList.add("tracking-progress-fill--delivered");
          }
          window.clearInterval(countdownInterval);
          countdownInterval = null;
          return;
        }
        if (order.order_status === "CANCELLED") {
          countdownEl.textContent = "CANCELLED";
          countdownNoteEl.textContent = "Order cancelled";
          if (progressFillEl) {
            progressFillEl.style.width = "100%";
            progressFillEl.classList.add("tracking-progress-fill--delayed");
          }
          window.clearInterval(countdownInterval);
          countdownInterval = null;
          return;
        }
        const targetMs = order.estimated_delivery_at
          ? new Date(order.estimated_delivery_at).getTime()
          : new Date(order.placed_at || order.created_at).getTime() + 20 * 60 * 1000;
        const remSec = Math.floor((targetMs - (Date.now() + clockOffsetMs)) / 1000);
        if (remSec > 0) {
          countdownEl.textContent = formatMmSs(remSec);
          countdownNoteEl.textContent = "Your order is on its way to you (20-min window)";
          if (progressFillEl) {
            const pct = Math.min(96, Math.max(8, Math.round(((1200 - remSec) / 1200) * 100)));
            progressFillEl.style.width = `${pct}%`;
          }
        } else {
          countdownEl.textContent = "00:00 DELAYED";
          countdownNoteEl.textContent = "Running slightly delayed — staff on the way";
          if (progressFillEl) {
            progressFillEl.style.width = "100%";
            progressFillEl.classList.add("tracking-progress-fill--delayed");
          }
          window.clearInterval(countdownInterval);
          countdownInterval = null;
        }
      };

      tick();
      if (order.order_status !== "DELIVERED" && order.order_status !== "CANCELLED") {
        countdownInterval = window.setInterval(tick, 1000);
      }
    } else {
      timerBox.hidden = true;
      pickupBox.hidden = false;
      const meta = getOrderStatusMeta(order.order_status);
      statusBadge.className = `badge ${meta.badge}`;
      statusBadge.textContent = meta.label;
    }

    const readyCallout = document.getElementById("tracking-ready-callout");
    const readyText = document.getElementById("tracking-ready-text");
    const cancelCallout = document.getElementById("tracking-cancelled-callout");

    readyCallout.hidden = true;
    cancelCallout.hidden = true;
    if (order.order_status === "READY_FOR_PICKUP") {
      readyText.textContent = `Token ${order.token_number} is ready! Collect your order from the canteen counter.`;
      readyCallout.hidden = false;
    } else if (order.order_status === "OUT_FOR_DELIVERY") {
      readyText.textContent = `Canteen staff is out for delivery to ${order.delivery_location}.`;
      readyCallout.hidden = false;
    } else if (order.order_status === "CANCELLED") {
      cancelCallout.hidden = false;
    }

    // Build Timeline
    const steps = isDelivery ? TEACHER_STEPS : STUDENT_STEPS;
    const historyByStatus = new Map();
    for (const h of order.order_status_history || []) {
      historyByStatus.set(h.new_status, h);
    }

    const currentIdx = steps.findIndex((s) => s.key === order.order_status);
    const timelineEl = document.getElementById("status-timeline");
    const timelineFrag = document.createDocumentFragment();

    steps.forEach((step, idx) => {
      const stepClone = cloneTemplate("tpl-timeline-step");
      const li = stepClone.querySelector(".timeline-step");
      const titleEl = stepClone.querySelector("[data-slot='title']");
      const descEl = stepClone.querySelector("[data-slot='desc']");
      const timeEl = stepClone.querySelector("[data-slot='time']");

      titleEl.textContent = step.title;
      descEl.textContent = step.desc;

      if (order.order_status === "CANCELLED") {
        if (historyByStatus.has(step.key)) li.classList.add("timeline-step--done");
      } else if (idx < currentIdx || (idx === currentIdx && ["COLLECTED", "DELIVERED"].includes(order.order_status))) {
        li.classList.add("timeline-step--done");
      } else if (idx === currentIdx) {
        li.classList.add("timeline-step--active");
      }

      const hist = historyByStatus.get(step.key);
      timeEl.textContent = hist ? formatDateTime(hist.created_at) : "";
      timelineFrag.appendChild(stepClone);
    });

    if (order.order_status === "CANCELLED") {
      const cancelClone = cloneTemplate("tpl-timeline-step");
      const li = cancelClone.querySelector(".timeline-step");
      li.classList.add("timeline-step--cancelled");
      cancelClone.querySelector("[data-slot='title']").textContent = "Order Cancelled";
      cancelClone.querySelector("[data-slot='desc']").textContent =
        historyByStatus.get("CANCELLED")?.note || "This order was cancelled.";
      const hist = historyByStatus.get("CANCELLED");
      cancelClone.querySelector("[data-slot='time']").textContent = hist ? formatDateTime(hist.created_at) : "";
      timelineFrag.appendChild(cancelClone);
    }

    timelineEl.replaceChildren(timelineFrag);

    // Order Sidebar Metadata
    document.getElementById("tracking-order-id").textContent = `Order ID: ${order.id}`;
    document.getElementById("tracking-placed-at").textContent = formatDateTime(order.placed_at || order.created_at);

    const payMeta = getPaymentStatusMeta(order.payment_status);
    const payBadge = document.getElementById("tracking-payment-badge");
    payBadge.className = `badge ${payMeta.badge}`;
    payBadge.textContent = `${order.payment_method} (${payMeta.label})`;

    const locRow = document.getElementById("tracking-delivery-loc-row");
    const slotRow = document.getElementById("tracking-pickup-slot-row");
    const slotValEl = document.getElementById("tracking-pickup-slot");
    if (isDelivery && order.delivery_location) {
      locRow.hidden = false;
      document.getElementById("tracking-delivery-loc").textContent = order.delivery_location;
      if (slotRow) slotRow.hidden = true;
    } else if (!isDelivery && order.pickup_slot && slotRow && slotValEl) {
      locRow.hidden = true;
      slotValEl.textContent = formatPickupSlot(order.pickup_slot);
      slotRow.hidden = false;
    } else {
      locRow.hidden = true;
      if (slotRow) slotRow.hidden = true;
    }

    const itemsWrap = document.getElementById("tracking-items-list");
    const itemsFrag = document.createDocumentFragment();
    for (const item of order.order_items || []) {
      const itemRow = cloneTemplate("tpl-tracking-item");
      itemRow.querySelector("[data-slot='name']").textContent = item.food_name_snapshot;
      itemRow.querySelector("[data-slot='qty']").textContent = String(item.quantity);
      itemRow.querySelector("[data-slot='subtotal']").textContent = formatCurrency(item.subtotal);
      itemsFrag.appendChild(itemRow);
    }
    itemsWrap.replaceChildren(itemsFrag);

    document.getElementById("tracking-total").textContent = formatCurrency(order.total_amount);
    document.getElementById("tracking-receipt-btn").href = `receipt.html?order_id=${encodeURIComponent(order.id)}`;

    renderIcons(layoutEl);
  }

  renderOrderSwitcher();
  renderTrackedOrder(activeOrder);

  // Supabase Realtime updates for instant live order progress
  supabase
    .channel(`tracking-user-${user.id}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "orders", filter: `user_id=eq.${user.id}` },
      async (payload) => {
        const updatedId = payload.new?.id;
        if (!updatedId) return;
        const { data: refreshed } = await supabase
          .from("orders")
          .select("*, order_items(*), order_status_history(*)")
          .eq("id", updatedId)
          .maybeSingle();

        if (!refreshed) return;
        const idx = ordersList.findIndex((o) => o.id === refreshed.id);
        if (idx >= 0) ordersList[idx] = refreshed;
        else ordersList.unshift(refreshed);

        if (activeOrder.id === refreshed.id) {
          activeOrder = refreshed;
          renderTrackedOrder(activeOrder);
          const meta = getOrderStatusMeta(refreshed.order_status);
          showToast(`Token ${refreshed.token_number}`, `Status updated: ${meta.label}`, "info");
        }
        renderOrderSwitcher();
      }
    )
    .subscribe((status) => {
      const label = document.getElementById("realtime-status-label");
      if (label) {
        label.textContent =
          status === "SUBSCRIBED" ? "Live Updates Connected" : "Syncing Order Status…";
      }
    });
}

initOrderTrackingPage();
