import { getServerClockOffsetMs, getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
import { initAdminPageShell } from "./admin.js";
import {
  cloneTemplate,
  confirmAction,
  formatCurrency,
  formatDateTime,
  getOrderStatusMeta,
  getPaymentStatusMeta,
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
  const tbody = document.getElementById("admin-orders-tbody");
  const emptyState = document.getElementById("orders-empty-state");
  const auditListEl = document.getElementById("audit-log-list");

  const searchInput = document.getElementById("orders-search-input");
  const typeFilter = document.getElementById("orders-type-filter");
  const statusFilter = document.getElementById("orders-status-filter");
  const paymentFilter = document.getElementById("orders-payment-filter");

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

    const filtered = orders.filter((o) => {
      if (typeVal !== "all" && o.order_type !== typeVal) return false;
      if (statusVal === "active" && !ACTIVE_STATUSES.has(o.order_status)) return false;
      if (statusVal !== "all" && statusVal !== "active" && o.order_status !== statusVal) return false;
      if (payVal !== "all" && o.payment_status !== payVal) return false;

      if (q) {
        const cust = o.profiles || {};
        const hay = `${o.token_number || ""} ${o.id} ${cust.full_name || ""} ${cust.roll_number || ""} ${
          cust.teacher_id || ""
        } ${o.delivery_location || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      tbody.replaceChildren();
      emptyState.hidden = false;
      return;
    }

    emptyState.hidden = true;
    const frag = document.createDocumentFragment();

    for (const order of filtered) {
      const row = cloneTemplate("tpl-admin-order-row");
      const cust = order.profiles || {};
      const isDelivery = order.order_type === "DELIVERY";
      const stMeta = getOrderStatusMeta(order.order_status);
      const payMeta = getPaymentStatusMeta(order.payment_status);

      row.querySelector("[data-slot='token']").textContent = order.token_number || "—";
      row.querySelector("[data-slot='order-id']").textContent = `ID: ${order.id.slice(0, 8)}…`;
      row.querySelector("[data-slot='placed-at']").textContent = formatDateTime(
        order.placed_at || order.created_at
      );

      row.querySelector("[data-slot='customer-name']").textContent = cust.full_name || "Customer";
      row.querySelector("[data-slot='customer-meta']").textContent =
        cust.role === "teacher"
          ? `Teacher \u2022 ${cust.teacher_id || "-"}`
          : `Student \u2022 ${cust.roll_number || "-"}`;
      row.querySelector("[data-slot='customer-phone']").textContent = cust.phone || "—";

      const locEl = row.querySelector("[data-slot='delivery-loc']");
      if (isDelivery && order.delivery_location) {
        locEl.textContent = `Deliver to: ${order.delivery_location}`;
        locEl.hidden = false;
      }

      row.querySelector("[data-slot='items-list']").textContent = (order.order_items || [])
        .map((i) => `${i.food_name_snapshot} x${i.quantity}`)
        .join(", ");

      const notesEl = row.querySelector("[data-slot='notes']");
      if (order.special_instructions) {
        notesEl.textContent = `Note: ${order.special_instructions}`;
        notesEl.hidden = false;
      }

      row.querySelector("[data-slot='total']").textContent = formatCurrency(order.total_amount);

      const payBadge = row.querySelector("[data-slot='payment-status']");
      payBadge.textContent = payMeta.label;
      payBadge.classList.add(payMeta.badge);
      row.querySelector("[data-slot='payment-method']").textContent =
        order.payment_method === "RAZORPAY" ? "Razorpay" : isDelivery ? "COD" : "Cash at Counter";
      row.querySelector("[data-slot='txn-id']").textContent = order.transaction_id || "";

      const statusBadge = row.querySelector("[data-slot='order-status']");
      statusBadge.textContent = stMeta.label;
      statusBadge.classList.add(stMeta.badge);

      const countdownEl = row.querySelector("[data-slot='countdown']");
      if (isDelivery) {
        countdownEl.hidden = false;
        countdownEl.dataset.orderId = order.id;
        countdownEl.dataset.status = order.order_status;
        countdownEl.dataset.target = order.estimated_delivery_at || "";
        updateSingleCountdownEl(countdownEl, order);
      }

      // Action Buttons
      const prepBtn = row.querySelector("[data-action='preparing']");
      const readyBtn = row.querySelector("[data-action='ready-or-out']");
      const completeBtn = row.querySelector("[data-action='complete']");
      const markPaidBtn = row.querySelector("[data-action='mark-paid']");
      const cancelBtn = row.querySelector("[data-action='cancel']");

      const isTerminal = ["COLLECTED", "DELIVERED", "CANCELLED"].includes(order.order_status);

      readyBtn.textContent = isDelivery ? "Out for Delivery" : "Ready for Pickup";
      completeBtn.textContent = isDelivery ? "Mark Delivered" : "Mark Collected";

      if (isTerminal) {
        prepBtn.hidden = true;
        readyBtn.hidden = true;
        completeBtn.hidden = true;
        cancelBtn.hidden = true;
      } else {
        prepBtn.disabled = order.order_status === "PREPARING";
        prepBtn.addEventListener("click", () => runOrderStatusAction(order, "PREPARING"));

        const nextReadyStatus = isDelivery ? "OUT_FOR_DELIVERY" : "READY_FOR_PICKUP";
        readyBtn.disabled = order.order_status === nextReadyStatus;
        readyBtn.addEventListener("click", () => runOrderStatusAction(order, nextReadyStatus));

        const finalStatus = isDelivery ? "DELIVERED" : "COLLECTED";
        completeBtn.addEventListener("click", () => runOrderStatusAction(order, finalStatus));

        cancelBtn.addEventListener("click", () => runOrderStatusAction(order, "CANCELLED"));
      }

      if (
        order.payment_method === "COD" &&
        order.payment_status === "PENDING" &&
        order.order_status !== "CANCELLED"
      ) {
        markPaidBtn.hidden = false;
        markPaidBtn.addEventListener("click", async () => {
          const ok = await confirmAction({
            title: `Confirm Cash Received (${formatCurrency(order.total_amount)})?`,
            message: `Mark Token ${order.token_number} as PAID in cash?`,
            confirmLabel: "Mark Paid",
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

      frag.appendChild(row);
    }
    tbody.replaceChildren(frag);
  }

  function updateSingleCountdownEl(el, order) {
    if (order.order_status === "DELIVERED" || order.delivered_at) {
      el.textContent = "DELIVERED";
      el.style.color = "var(--success)";
      return;
    }
    if (order.order_status === "CANCELLED") {
      el.textContent = "CANCELLED";
      el.style.color = "var(--danger)";
      return;
    }
    if (!order.estimated_delivery_at) return;
    const remSec = Math.floor(
      (new Date(order.estimated_delivery_at).getTime() - (Date.now() + clockOffsetMs)) / 1000
    );
    if (remSec > 0) {
      el.textContent = `Timer: ${formatMmSs(remSec)}`;
      el.style.color = "var(--brand-navy)";
    } else {
      el.textContent = "00:00 DELAYED";
      el.style.color = "var(--danger)";
    }
  }

  // Live 1s ticker for all visible Teacher Delivery countdowns
  window.setInterval(() => {
    tbody.querySelectorAll("[data-slot='countdown'][data-order-id]").forEach((el) => {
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
}

initAdminOrdersPage();
