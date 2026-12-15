import { APP_CONFIG } from "./config.js";
import { getServerClockOffsetMs, getSupabaseClient } from "./supabase.js";
import { getDashboardUrlForRole, requireAuthenticatedProfile } from "./auth.js";
import {
  cloneTemplate,
  formatCurrency,
  formatDate,
  formatPickupSlot,
  formatTime,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  initSharedShell,
  renderIcons,
  showToast,
} from "./utils.js";

function formatMmSs(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

async function initReceiptPage() {
  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher", "admin"]);
  if (!auth) return;

  const { user, profile } = auth;
  const dashUrl = getDashboardUrlForRole(profile.role);

  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "bottom-menu-link", "dashboard-return-btn"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.href = dashUrl;
  });

  const loadingEl = document.getElementById("receipt-loading");
  const sheetEl = document.getElementById("receipt-sheet");
  const actionsBar = document.getElementById("receipt-actions-bar");
  const errorState = document.getElementById("receipt-error-state");
  const errorMsgEl = document.getElementById("receipt-error-msg");

  const params = new URLSearchParams(window.location.search);
  const orderIdParam = params.get("order_id");
  const tokenParam = params.get("token");

  const supabase = getSupabaseClient();
  let orderQuery = supabase
    .from("orders")
    .select("*, order_items(*), profiles(full_name, role, roll_number, teacher_id)")
    .limit(1);

  if (orderIdParam) {
    orderQuery = orderQuery.eq("id", orderIdParam);
  } else if (tokenParam) {
    orderQuery = orderQuery.eq("token_number", tokenParam.toUpperCase());
  } else {
    orderQuery = orderQuery.eq("user_id", user.id).order("created_at", { ascending: false });
  }

  const [{ data: orderRows, error }, clockOffsetMs] = await Promise.all([
    orderQuery,
    getServerClockOffsetMs(),
  ]);

  loadingEl.hidden = true;

  if (error || !orderRows || orderRows.length === 0) {
    if (errorMsgEl && error?.message) errorMsgEl.textContent = error.message;
    errorState.hidden = false;
    return;
  }

  let currentOrder = orderRows[0];
  let countdownTimer = null;

  function renderReceipt(order) {
    const ownerProfile = order.profiles || profile;
    const isDelivery = order.order_type === "DELIVERY";
    const orderStatusMeta = getOrderStatusMeta(order.order_status);
    const paymentStatusMeta = getPaymentStatusMeta(order.payment_status);

    document.getElementById("receipt-canteen-name").textContent = APP_CONFIG.CANTEEN_NAME;
    document.getElementById("receipt-order-id").textContent = `Order ID: ${order.id}`;
    document.getElementById("receipt-token-number").textContent = order.token_number || "PENDING";
    document.getElementById("receipt-customer-name").textContent = ownerProfile.full_name || "N/A";
    document.getElementById("receipt-user-role").textContent =
      ownerProfile.role === "teacher" ? "Teacher" : ownerProfile.role === "admin" ? "Admin" : "Student";

    const headerBand = document.getElementById("receipt-header-band");
    if (headerBand) {
      headerBand.classList.toggle("receipt-header-band--teacher", isDelivery);
    }

    const footerHint = document.getElementById("receipt-footer-hint");
    if (footerHint) {
      footerHint.textContent = isDelivery
        ? "Faculty Delivery Window: 20 Minutes"
        : order.pickup_slot
        ? `Scheduled Counter Pickup: ${formatPickupSlot(order.pickup_slot)}`
        : "Present Token at Canteen Counter";
    }

    const idLabelEl = document.getElementById("receipt-id-label");
    const idValEl = document.getElementById("receipt-id-value");
    if (ownerProfile.role === "teacher") {
      idLabelEl.textContent = "Teacher ID";
      idValEl.textContent = ownerProfile.teacher_id || "N/A";
    } else {
      idLabelEl.textContent = "Student Roll Number";
      idValEl.textContent = ownerProfile.roll_number || "N/A";
    }

    const placedTimestamp = order.placed_at || order.created_at;
    document.getElementById("receipt-order-date").textContent = formatDate(placedTimestamp);
    document.getElementById("receipt-order-time").textContent = formatTime(placedTimestamp);

    const statusBadge = document.getElementById("receipt-order-status");
    statusBadge.className = `badge ${orderStatusMeta.badge}`;
    statusBadge.textContent = orderStatusMeta.label;

    document.getElementById("receipt-payment-method").textContent =
      order.payment_method === "RAZORPAY"
        ? "Razorpay Online"
        : isDelivery
        ? "Cash on Delivery"
        : "Cash at Counter";

    const payBadge = document.getElementById("receipt-payment-status");
    payBadge.className = `badge ${paymentStatusMeta.badge}`;
    payBadge.textContent = paymentStatusMeta.label;

    document.getElementById("receipt-transaction-id").textContent =
      order.transaction_id || (order.payment_method === "COD" ? "Pay in Cash" : "N/A");

    const deliveryRow = document.getElementById("receipt-delivery-row");
    const deliveryLocEl = document.getElementById("receipt-delivery-location");
    const pickupSlotRow = document.getElementById("receipt-pickup-slot-row");
    const pickupSlotEl = document.getElementById("receipt-pickup-slot");
    if (isDelivery && order.delivery_location) {
      deliveryLocEl.textContent = order.delivery_location;
      deliveryRow.hidden = false;
      if (pickupSlotRow) pickupSlotRow.hidden = true;
    } else if (!isDelivery && order.pickup_slot && pickupSlotRow && pickupSlotEl) {
      deliveryRow.hidden = true;
      pickupSlotEl.textContent = formatPickupSlot(order.pickup_slot);
      pickupSlotRow.hidden = false;
    } else {
      deliveryRow.hidden = true;
      if (pickupSlotRow) pickupSlotRow.hidden = true;
    }

    // Track Links
    ["track-order-link", "mobile-track-link", "bottom-track-link"].forEach((id) => {
      const link = document.getElementById(id);
      if (link) {
        link.href = `order-tracking.html?order_id=${encodeURIComponent(order.id)}`;
      }
    });

    // Fulfillment Banner & Server-Timestamped Teacher 20-Min Countdown
    const noticeBox = document.getElementById("fulfillment-notice-box");
    const headlineEl = document.getElementById("fulfillment-headline");
    const msgEl = document.getElementById("fulfillment-message");
    const countdownPanel = document.getElementById("teacher-countdown-panel");
    const countdownCaption = document.getElementById("countdown-caption");
    const countdownDisplay = document.getElementById("teacher-countdown-display");
    const progressWrap = document.getElementById("receipt-delivery-progress");
    const progressFill = document.getElementById("receipt-delivery-progress-fill");

    if (countdownTimer) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }

    if (isDelivery) {
      noticeBox.classList.add("fulfillment-notice-box--teacher");
      countdownPanel.hidden = false;
      if (progressWrap) progressWrap.hidden = false;

      const updateDeliveryCountdown = () => {
        countdownDisplay.classList.remove("countdown-display--delivered", "countdown-display--delayed");
        progressFill?.classList.remove("delivery-progress-fill--delivered", "delivery-progress-fill--delayed");

        if (order.order_status === "DELIVERED" || order.delivered_at) {
          headlineEl.textContent = "Order Delivered";
          msgEl.textContent = `Delivered to ${order.delivery_location || "your campus location"} at ${formatTime(order.delivered_at || order.updated_at)}.`;
          countdownCaption.textContent = "Delivery Status";
          countdownDisplay.textContent = "DELIVERED";
          countdownDisplay.classList.add("countdown-display--delivered");
          if (progressFill) {
            progressFill.style.width = "100%";
            progressFill.classList.add("delivery-progress-fill--delivered");
          }
          if (countdownTimer) {
            window.clearInterval(countdownTimer);
            countdownTimer = null;
          }
          return;
        }

        if (order.order_status === "CANCELLED") {
          headlineEl.textContent = "Order Cancelled";
          msgEl.textContent = "This delivery order has been cancelled.";
          countdownCaption.textContent = "Delivery Status";
          countdownDisplay.textContent = "CANCELLED";
          countdownDisplay.classList.add("countdown-display--delayed");
          if (progressFill) {
            progressFill.style.width = "100%";
            progressFill.classList.add("delivery-progress-fill--delayed");
          }
          if (countdownTimer) {
            window.clearInterval(countdownTimer);
            countdownTimer = null;
          }
          return;
        }

        const targetMs = order.estimated_delivery_at
          ? new Date(order.estimated_delivery_at).getTime()
          : new Date(placedTimestamp).getTime() + 20 * 60 * 1000;
        const remainingSec = Math.floor((targetMs - (Date.now() + clockOffsetMs)) / 1000);

        if (remainingSec > 0) {
          headlineEl.textContent = "Your order is on its way to you — reaching you in 20 minutes.";
          msgEl.textContent = `Canteen staff will deliver your order directly to ${order.delivery_location || "your designated location"}.`;
          countdownCaption.textContent = "Delivery Countdown";
          countdownDisplay.textContent = formatMmSs(remainingSec);
          if (progressFill) {
            const pct = Math.min(96, Math.max(8, Math.round(((1200 - remainingSec) / 1200) * 100)));
            progressFill.style.width = `${pct}%`;
          }
        } else {
          headlineEl.textContent = "Delivery Delayed — Staff On The Way";
          msgEl.textContent =
            "The 20-minute window has elapsed. Our delivery runner is en route to your location right now.";
          countdownCaption.textContent = "Status";
          countdownDisplay.textContent = "00:00 DELAYED";
          countdownDisplay.classList.add("countdown-display--delayed");
          if (progressFill) {
            progressFill.style.width = "100%";
            progressFill.classList.add("delivery-progress-fill--delayed");
          }
          if (countdownTimer) {
            window.clearInterval(countdownTimer);
            countdownTimer = null;
          }
        }
      };

      updateDeliveryCountdown();
      if (order.order_status !== "DELIVERED" && order.order_status !== "CANCELLED") {
        countdownTimer = window.setInterval(updateDeliveryCountdown, 1000);
      }
    } else {
      noticeBox.classList.remove("fulfillment-notice-box--teacher");
      countdownPanel.hidden = true;
      if (progressWrap) progressWrap.hidden = true;
      headlineEl.textContent =
        order.order_status === "COLLECTED"
          ? "Order Collected"
          : order.order_status === "READY_FOR_PICKUP"
          ? "Ready for Counter Pickup"
          : order.order_status === "CANCELLED"
          ? "Order Cancelled"
          : "Order Confirmed";
      msgEl.textContent =
        order.order_status === "CANCELLED"
          ? "This order was cancelled."
          : order.pickup_slot
          ? `Your order is scheduled for ${formatPickupSlot(order.pickup_slot)}. Please collect your order from the canteen counter using your token number.`
          : "Your order has been placed successfully. Please collect your order from the canteen counter using your token number.";
    }

    // Populate Ordered Items Table
    const tbody = document.getElementById("receipt-items-tbody");
    const frag = document.createDocumentFragment();
    for (const item of order.order_items || []) {
      const row = cloneTemplate("tpl-receipt-row");
      row.querySelector("[data-slot='name']").textContent = item.food_name_snapshot;
      row.querySelector("[data-slot='unit-price']").textContent = formatCurrency(item.unit_price_snapshot);
      row.querySelector("[data-slot='qty']").textContent = String(item.quantity);
      row.querySelector("[data-slot='subtotal']").textContent = formatCurrency(item.subtotal);
      frag.appendChild(row);
    }
    tbody.replaceChildren(frag);

    document.getElementById("receipt-subtotal").textContent = formatCurrency(order.subtotal);
    document.getElementById("receipt-charges").textContent = formatCurrency(order.platform_fee || 0);
    document.getElementById("receipt-total").textContent = formatCurrency(order.total_amount);

    sheetEl.hidden = false;
    actionsBar.hidden = false;
    renderIcons(sheetEl);
  }

  renderReceipt(currentOrder);

  // Realtime sync on this order (stops countdown automatically if marked DELIVERED!)
  supabase
    .channel(`receipt-${currentOrder.id}`)
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${currentOrder.id}` },
      (payload) => {
        if (payload.new) {
          currentOrder = { ...currentOrder, ...payload.new };
          renderReceipt(currentOrder);
        }
      }
    )
    .subscribe();

  document.getElementById("print-receipt-btn")?.addEventListener("click", () => {
    window.print();
  });

  document.getElementById("download-pdf-btn")?.addEventListener("click", () => {
    if (!window.jspdf || typeof window.jspdf.jsPDF !== "function") {
      showToast("PDF Library Missing", "Opening Print dialog instead.", "warning");
      window.print();
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const owner = currentOrder.profiles || profile;
    const left = 48;
    let y = 52;

    doc.setFillColor(51, 48, 41);
    doc.rect(0, 0, 595, 92, "F");
    doc.setFillColor(255, 169, 59);
    doc.rect(0, 88, 595, 4, "F");
    doc.setTextColor(255, 249, 238);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text(APP_CONFIG.CANTEEN_NAME, left, 40);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Official Digital Receipt  |  Order ID: ${currentOrder.id}`, left, 62);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(22);
    doc.text(`TOKEN: ${currentOrder.token_number || "PENDING"}`, 547, 50, { align: "right" });

    y = 122;
    doc.setTextColor(29, 28, 21);
    doc.setFontSize(11);
    const metaLines = [
      [`Customer: ${owner.full_name}`, `Role: ${owner.role.toUpperCase()}`],
      [
        owner.role === "teacher" ? `Teacher ID: ${owner.teacher_id || "-"}` : `Roll No: ${owner.roll_number || "-"}`,
        `Date: ${formatDate(currentOrder.placed_at || currentOrder.created_at)} ${formatTime(currentOrder.placed_at || currentOrder.created_at)}`,
      ],
      [
        `Payment: ${currentOrder.payment_method} (${currentOrder.payment_status})`,
        `Order Status: ${getOrderStatusMeta(currentOrder.order_status).label}`,
      ],
      [
        `Transaction ID: ${currentOrder.transaction_id || "Cash Payment"}`,
        currentOrder.order_type === "DELIVERY"
          ? `Delivery: ${currentOrder.delivery_location || "-"}`
          : currentOrder.pickup_slot
          ? `Pickup Slot: ${formatPickupSlot(currentOrder.pickup_slot)}`
          : "Pickup: Counter",
      ],
    ];

    for (const [col1, col2] of metaLines) {
      doc.setFont("helvetica", "normal");
      doc.text(col1, left, y);
      doc.text(col2, 315, y);
      y += 20;
    }

    y += 14;
    doc.setFillColor(243, 237, 226);
    doc.rect(left, y - 14, 499, 24, "F");
    doc.setFont("helvetica", "bold");
    doc.text("Item", left + 8, y + 2);
    doc.text("Price", 345, y + 2, { align: "right" });
    doc.text("Qty", 415, y + 2, { align: "right" });
    doc.text("Subtotal", 539, y + 2, { align: "right" });
    y += 24;

    doc.setFont("helvetica", "normal");
    for (const item of currentOrder.order_items || []) {
      doc.text(String(item.food_name_snapshot).slice(0, 42), left + 8, y);
      doc.text(`INR ${Number(item.unit_price_snapshot).toFixed(2)}`, 345, y, { align: "right" });
      doc.text(String(item.quantity), 415, y, { align: "right" });
      doc.text(`INR ${Number(item.subtotal).toFixed(2)}`, 539, y, { align: "right" });
      y += 20;
    }

    y += 10;
    doc.setDrawColor(165, 37, 2);
    doc.line(left, y, 547, y);
    y += 22;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("Total Amount:", 380, y);
    doc.text(`INR ${Number(currentOrder.total_amount).toFixed(2)}`, 539, y, { align: "right" });

    y += 34;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(10);
    const footerNote =
      currentOrder.order_type === "DELIVERY"
        ? "Faculty Order: Delivery within 20 minutes to your campus location."
        : currentOrder.pickup_slot
        ? `Student Order (${formatPickupSlot(currentOrder.pickup_slot)}): Collect at the canteen counter using your token.`
        : "Student Order: Please collect your order from the canteen counter using your token number.";
    doc.text(footerNote, left, y);

    const fileToken = currentOrder.token_number || currentOrder.id.slice(0, 8);
    doc.save(`CampusBite-Receipt-${fileToken}.pdf`);
    showToast("PDF Downloaded", `Saved CampusBite-Receipt-${fileToken}.pdf`, "success");
  });
}

initReceiptPage();
