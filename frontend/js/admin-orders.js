import { getServerClockOffsetMs, getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
import { initAdminPageShell } from "./admin.js";
import {
  cloneTemplate,
  confirmAction,
  formatCurrency,
  formatDateTime,
  formatPickupSlot,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  populatePickupSlotSelect,
  showToast,
} from "./utils.js";

const ACTIVE_STATUSES = new Set([
  "ORDER_PLACED",
  "ORDER_ACCEPTED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "OUT_FOR_DELIVERY",
]);

function formatMmSs(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

async function initAdminOrdersPage() {
  const auth = await initAdminPageShell();
  if (!auth) return;

  const supabase = getSupabaseClient();
  const ordersListEl = document.getElementById("admin-orders-list");
  const emptyState = document.getElementById("orders-empty-state");
  const auditListEl = document.getElementById("audit-log-list");

  const searchInput = document.getElementById("orders-search-input");
  const typeFilter = document.getElementById("orders-type-filter");
  const statusFilter = document.getElementById("orders-status-filter");
  const paymentFilter = document.getElementById("orders-payment-filter");
  const slotFilter = document.getElementById("orders-slot-filter");
  const sortFilter = document.getElementById("orders-sort-filter");
  const dateFilter = document.getElementById("orders-date-filter");

  if (slotFilter) {
    populatePickupSlotSelect(slotFilter, "All Time Slots (6 AM \u2013 8 PM)", "all");
  }

  const initialParams = new URLSearchParams(window.location.search);
  const paramType = initialParams.get("type");
  const paramSlot = initialParams.get("slot");
  if (typeFilter && (paramType === "PICKUP" || paramType === "DELIVERY")) {
    typeFilter.value = paramType;
  }
  if (slotFilter && paramSlot) {
    slotFilter.value = paramSlot;
    if (sortFilter) sortFilter.value = "schedule";
  }

  let orders = [];
  let auditLogs = [];
  let clockOffsetMs = 0;

  async function fetchOrdersAndAudit() {
    const [ordersRes, auditRes, offset] = await Promise.all([
      supabase
        .from("orders")
        .select("*, order_items(*), profiles(full_name, role, phone, roll_number, teacher_id)")
        .not("order_status", "in", "(AWAITING_PAYMENT,PAYMENT_FAILED)")
        .order("created_at", { ascending: false })
        .limit(120),
      supabase
        .from("admin_audit_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),
      getServerClockOffsetMs(),
    ]);

    if (ordersRes.error) throw ordersRes.error;
    orders = ordersRes.data || [];
    auditLogs = auditRes.data || [];
    clockOffsetMs = offset;
  }

  function renderAuditLogs() {
    const frag = document.createDocumentFragment();
    for (const log of auditLogs) {
      const row = cloneTemplate("tpl-audit-row");
      row.querySelector("[data-slot='action']").textContent = log.action;
      row.querySelector("[data-slot='notes']").textContent = ` — ${log.notes || log.target_id}`;
      row.querySelector("[data-slot='time']").textContent = formatDateTime(log.created_at);
      frag.appendChild(row);
    }
    auditListEl.replaceChildren(frag);
  }

  async function runOrderStatusAction(order, newStatus) {
    if (newStatus === "CANCELLED") {
      const ok = await confirmAction({
        title: `Cancel Order ${order.token_number}?`,
        message: "Cancelling notifies the user and stops active fulfillment.",
        confirmLabel: "Cancel Order",
        danger: true,
      });
      if (!ok) return;
    }

    try {
      await invokeEdgeFunction(
        "admin-manage-order",
        { action: "update_status", order_id: order.id, new_status: newStatus },
        true
      );
      await fetchOrdersAndAudit();
      renderOrders();
      renderAuditLogs();
      showToast(
        "Order Updated",
        `Token ${order.token_number} -> ${getOrderStatusMeta(newStatus).label}`,
        "success"
      );
    } catch (err) {
      showToast("Update Failed", err.message, "error");
    }
  }

  function renderOrders() {
    const q = String(searchInput?.value || "").trim().toLowerCase();
    const typeVal = typeFilter?.value || "all";
    const statusVal = statusFilter?.value || "active";
    const payVal = paymentFilter?.value || "all";
    const slotVal = slotFilter?.value || "all";
    const sortVal = sortFilter?.value || "latest";
    const dateVal = dateFilter?.value || "all";
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const filtered = orders.filter((o) => {
      if (typeVal !== "all" && o.order_type !== typeVal) return false;
      if (statusVal === "active" && !ACTIVE_STATUSES.has(o.order_status)) return false;
      if (statusVal !== "all" && statusVal !== "active" && o.order_status !== statusVal) return false;
      if (payVal !== "all" && o.payment_status !== payVal) return false;
      if (slotVal !== "all" && o.pickup_slot !== slotVal) return false;
      if (dateVal !== "all") {
        const ts = new Date(o.placed_at || o.created_at).getTime();
        if (dateVal === "today" && ts < startOfToday.getTime()) return false;
        if (dateVal === "7d" && ts < now - 7 * 24 * 60 * 60 * 1000) return false;
      }

      if (q) {
        const cust = o.profiles || {};
        const slotText = o.pickup_slot ? `${o.pickup_slot} ${formatPickupSlot(o.pickup_slot)}` : "";
        const hay = `${o.token_number || ""} ${o.id} ${cust.full_name || ""} ${cust.roll_number || ""} ${
          cust.teacher_id || ""
        } ${o.delivery_location || ""} ${slotText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortVal === "schedule") {
      filtered.sort((a, b) => {
        const sa = a.pickup_slot || "99:99";
        const sb = b.pickup_slot || "99:99";
        if (sa !== sb) return sa.localeCompare(sb);
        return new Date(a.placed_at || a.created_at) - new Date(b.placed_at || b.created_at);
      });
    }

    if (filtered.length === 0) {
      ordersListEl.replaceChildren();
      emptyState.hidden = false;
      return;
    }

    emptyState.hidden = true;
    const frag = document.createDocumentFragment();

    for (const order of filtered) {
      const card = cloneTemplate("tpl-admin-order-card");
      const cust = order.profiles || {};
      const isDelivery = order.order_type === "DELIVERY";
      const stMeta = getOrderStatusMeta(order.order_status);
      const payMeta = getPaymentStatusMeta(order.payment_status);

      card.querySelector("[data-slot='token']").textContent = order.token_number || "PENDING";
      const typeBadge = card.querySelector("[data-slot='order-type-badge']");
      if (typeBadge) {
        typeBadge.textContent = isDelivery ? "Faculty Delivery" : "Student Pickup";
        typeBadge.className = isDelivery ? "badge badge-accent" : "badge badge-info";
      }

      card.querySelector("[data-slot='order-id']").textContent = `Order #${order.id.slice(0, 8).toUpperCase()}`;
      card.querySelector("[data-slot='placed-at']").textContent = formatDateTime(
        order.placed_at || order.created_at
      );

      card.querySelector("[data-slot='customer-name']").textContent = cust.full_name || "Customer";
      card.querySelector("[data-slot='customer-meta']").textContent =
        cust.role === "teacher"
          ? `Teacher \u2022 ${cust.teacher_id || "-"}`
          : `Student \u2022 ${cust.roll_number || "-"}`;
      card.querySelector("[data-slot='customer-phone']").textContent = cust.phone || "N/A";

      const locEl = card.querySelector("[data-slot='delivery-loc']");
      const pickupSlotEl = card.querySelector("[data-slot='pickup-slot']");
      const headerSlotEl = card.querySelector("[data-slot='header-slot']");
      if (isDelivery && order.delivery_location) {
        locEl.textContent = `Deliver to: ${order.delivery_location}`;
        locEl.hidden = false;
      } else if (!isDelivery && order.pickup_slot) {
        const formattedSlot = formatPickupSlot(order.pickup_slot);
        if (pickupSlotEl) {
          pickupSlotEl.textContent = `Pickup Schedule: ${formattedSlot}`;
          pickupSlotEl.hidden = false;
        }
        if (headerSlotEl) {
          headerSlotEl.textContent = `Slot: ${formattedSlot}`;
          headerSlotEl.hidden = false;
        }
      }

      card.querySelector("[data-slot='items-list']").textContent = (order.order_items || [])
        .map((i) => `${i.food_name_snapshot} x${i.quantity}`)
        .join(", ");

      const notesEl = card.querySelector("[data-slot='notes']");
      if (order.special_instructions) {
        notesEl.textContent = `Kitchen Note: ${order.special_instructions}`;
        notesEl.hidden = false;
      }

      card.querySelector("[data-slot='total']").textContent = formatCurrency(order.total_amount);

      const payBadge = card.querySelector("[data-slot='payment-status']");
      payBadge.textContent = payMeta.label;
      payBadge.className = `badge ${payMeta.badge}`;
      card.querySelector("[data-slot='payment-method']").textContent =
        order.payment_method === "RAZORPAY" ? "Razorpay Online" : isDelivery ? "Cash on Delivery" : "Cash at Counter";
      card.querySelector("[data-slot='txn-id']").textContent = order.transaction_id || "";

      const statusBadge = card.querySelector("[data-slot='order-status']");
      statusBadge.textContent = stMeta.label;
      statusBadge.className = `badge ${stMeta.badge}`;

      const countdownEl = card.querySelector("[data-slot='countdown']");
      if (isDelivery) {
        countdownEl.hidden = false;
        countdownEl.dataset.orderId = order.id;
        countdownEl.dataset.status = order.order_status;
        countdownEl.dataset.target = order.estimated_delivery_at || "";
        updateSingleCountdownEl(countdownEl, order);
      }

      // Organized 2-Zone Actions
      const workflowZone = card.querySelector("[data-slot='workflow-zone']");
      const utilityZone = card.querySelector("[data-slot='utility-zone']");
      const footerEl = card.querySelector("[data-slot='actions-footer']");
      const prepBtn = card.querySelector("[data-action='preparing']");
      const readyBtn = card.querySelector("[data-action='ready-or-out']");
      const completeBtn = card.querySelector("[data-action='complete']");
      const markPaidBtn = card.querySelector("[data-action='mark-paid']");
      const cancelBtn = card.querySelector("[data-action='cancel']");

      const isTerminal = ["COLLECTED", "DELIVERED", "CANCELLED"].includes(order.order_status);
      const nextReadyStatus = isDelivery ? "OUT_FOR_DELIVERY" : "READY_FOR_PICKUP";
      const finalStatus = isDelivery ? "DELIVERED" : "COLLECTED";

      readyBtn.textContent = isDelivery ? "2. Out for Delivery" : "2. Ready for Pickup";
      completeBtn.textContent = isDelivery ? "3. Mark Delivered" : "3. Mark Collected";

      if (isTerminal) {
        if (workflowZone) workflowZone.hidden = true;
        cancelBtn.hidden = true;
      } else {
        const passedPreparing = ["PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY"].includes(order.order_status);
        const passedReady = order.order_status === nextReadyStatus;

        if (passedPreparing) {
          prepBtn.classList.add("btn-stage-done");
          prepBtn.disabled = true;
        }
        if (passedReady) {
          readyBtn.classList.add("btn-stage-done");
          readyBtn.disabled = true;
        }

        prepBtn.addEventListener("click", () => runOrderStatusAction(order, "PREPARING"));
        readyBtn.addEventListener("click", () => runOrderStatusAction(order, nextReadyStatus));
        completeBtn.addEventListener("click", () => runOrderStatusAction(order, finalStatus));
        cancelBtn.addEventListener("click", () => runOrderStatusAction(order, "CANCELLED"));
      }

      const showCodCollect =
        order.payment_method === "COD" &&
        order.payment_status === "PENDING" &&
        order.order_status !== "CANCELLED";

      if (showCodCollect) {
        markPaidBtn.hidden = false;
        markPaidBtn.addEventListener("click", async () => {
          const ok = await confirmAction({
            title: `Confirm Cash Received (${formatCurrency(order.total_amount)})?`,
            message: `Mark Token ${order.token_number} as PAID in cash?`,
            confirmLabel: "Collect Cash",
          });
          if (!ok) return;
          markPaidBtn.disabled = true;
          try {
            await invokeEdgeFunction(
              "admin-manage-order",
              { action: "mark_cod_paid", order_id: order.id },
              true
            );
            await fetchOrdersAndAudit();
            renderOrders();
            renderAuditLogs();
            showToast("Payment Collected", `Token ${order.token_number} marked PAID.`, "success");
          } catch (err) {
            showToast("Error", err.message, "error");
            markPaidBtn.disabled = false;
          }
        });
      }

      if (isTerminal && !showCodCollect && footerEl) {
        if (utilityZone) utilityZone.hidden = true;
        footerEl.hidden = true;
      }

      frag.appendChild(card);
    }
    ordersListEl.replaceChildren(frag);
  }

  function updateSingleCountdownEl(el, order) {
    if (order.order_status === "DELIVERED" || order.delivered_at) {
      el.textContent = "DELIVERED";
      el.style.color = "var(--parchment-light)";
      el.style.backgroundColor = "var(--veg-green)";
      return;
    }
    if (order.order_status === "CANCELLED") {
      el.textContent = "CANCELLED";
      el.style.color = "var(--parchment-light)";
      el.style.backgroundColor = "var(--saffron-chili)";
      return;
    }
    if (!order.estimated_delivery_at) return;
    const remSec = Math.floor(
      (new Date(order.estimated_delivery_at).getTime() - (Date.now() + clockOffsetMs)) / 1000
    );
    if (remSec > 0) {
      el.textContent = `Timer: ${formatMmSs(remSec)}`;
      el.style.color = "var(--turmeric-gold)";
      el.style.backgroundColor = "var(--espresso-dark)";
    } else {
      el.textContent = "00:00 DELAYED";
      el.style.color = "var(--parchment-light)";
      el.style.backgroundColor = "var(--saffron-chili)";
    }
  }

  // Live 1s ticker for all visible Teacher Delivery countdowns
  window.setInterval(() => {
    ordersListEl.querySelectorAll("[data-slot='countdown'][data-order-id]").forEach((el) => {
      const order = orders.find((o) => o.id === el.dataset.orderId);
      if (order) updateSingleCountdownEl(el, order);
    });
  }, 1000);

  try {
    await fetchOrdersAndAudit();
    renderOrders();
    renderAuditLogs();

    // Realtime order queue listener
    supabase
      .channel("admin-orders-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, async () => {
        await fetchOrdersAndAudit();
        renderOrders();
        renderAuditLogs();
      })
      .subscribe();
  } catch (err) {
    showToast("Load Error", err.message || "Could not load orders.", "error");
  }

  document.getElementById("refresh-orders-btn")?.addEventListener("click", async () => {
    await fetchOrdersAndAudit();
    renderOrders();
    renderAuditLogs();
  });
  searchInput?.addEventListener("input", renderOrders);
  typeFilter?.addEventListener("change", renderOrders);
  statusFilter?.addEventListener("change", renderOrders);
  paymentFilter?.addEventListener("change", renderOrders);
  slotFilter?.addEventListener("change", renderOrders);
  sortFilter?.addEventListener("change", renderOrders);
  dateFilter?.addEventListener("change", renderOrders);
}

initAdminOrdersPage();
