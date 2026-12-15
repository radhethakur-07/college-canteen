import { getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
import { initAdminPageShell } from "./admin.js";
import {
  cloneTemplate,
  formatCurrency,
  formatPickupSlot,
  formatTime,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  showToast,
} from "./utils.js";

let dailyChartInstance = null;
let categoryChartInstance = null;

function renderCharts(dailyStats = [], categoryStats = []) {
  if (typeof window.Chart !== "function") return;

  const dailyCanvas = document.getElementById("daily-orders-chart");
  const catCanvas = document.getElementById("category-sales-chart");

  if (dailyCanvas) {
    if (dailyChartInstance) dailyChartInstance.destroy();
    dailyChartInstance = new window.Chart(dailyCanvas, {
      type: "bar",
      data: {
        labels: dailyStats.map((d) => d.label),
        datasets: [
          {
            label: "Revenue (INR)",
            data: dailyStats.map((d) => Number(d.revenue || 0)),
            backgroundColor: "#A52502",
            borderColor: "#1D1C15",
            borderWidth: 1.5,
            borderRadius: 4,
            yAxisID: "yRevenue",
          },
          {
            label: "Orders",
            data: dailyStats.map((d) => Number(d.orders_count || 0)),
            type: "line",
            borderColor: "#333029",
            backgroundColor: "#FFA93B",
            pointBorderColor: "#1D1C15",
            pointBorderWidth: 1.5,
            tension: 0.2,
            yAxisID: "yOrders",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 150 },
        plugins: { legend: { position: "bottom" } },
        scales: {
          yRevenue: {
            type: "linear",
            position: "left",
            beginAtZero: true,
            grid: { color: "rgba(29,28,21,0.12)" },
          },
          yOrders: {
            type: "linear",
            position: "right",
            beginAtZero: true,
            grid: { drawOnChartArea: false },
            ticks: { precision: 0 },
          },
        },
      },
    });
  }

  if (catCanvas) {
    if (categoryChartInstance) categoryChartInstance.destroy();
    const palette = ["#A52502", "#FFA93B", "#333029", "#C83E1B", "#5D594B", "#1B542F"];
    categoryChartInstance = new window.Chart(catCanvas, {
      type: "doughnut",
      data: {
        labels: categoryStats.map((c) => c.category_name),
        datasets: [
          {
            data: categoryStats.map((c) => Number(c.revenue || 0)),
            backgroundColor: palette,
            borderWidth: 2,
            borderColor: "#FFF9EE",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 150 },
        plugins: { legend: { position: "bottom" } },
      },
    });
  }
}

function renderSchedulePrepSection(ordersList = [], onPreparedReload) {
  const gridEl = document.getElementById("schedule-prep-grid");
  const emptyEl = document.getElementById("schedule-prep-empty");
  if (!gridEl || !emptyEl) return;

  const activePickup = ordersList.filter(
    (o) =>
      o.order_type === "PICKUP" &&
      o.pickup_slot &&
      ["ORDER_PLACED", "ORDER_ACCEPTED", "PREPARING", "READY_FOR_PICKUP"].includes(o.order_status)
  );

  if (activePickup.length === 0) {
    gridEl.replaceChildren();
    emptyEl.hidden = false;
    return;
  }

  emptyEl.hidden = true;
  const bySlot = new Map();
  for (const order of activePickup) {
    const key = order.pickup_slot;
    if (!bySlot.has(key)) bySlot.set(key, []);
    bySlot.get(key).push(order);
  }

  const sortedSlots = Array.from(bySlot.keys()).sort();
  const frag = document.createDocumentFragment();

  for (const slotKey of sortedSlots) {
    const slotOrders = bySlot.get(slotKey);
    const card = cloneTemplate("tpl-schedule-slot-card");
    card.querySelector("[data-slot='slot-label']").textContent = formatPickupSlot(slotKey);
    card.querySelector("[data-slot='order-count']").textContent =
      slotOrders.length === 1 ? "1 Order" : `${slotOrders.length} Orders`;

    const dishTotals = new Map();
    for (const o of slotOrders) {
      for (const item of o.order_items || []) {
        const prev = dishTotals.get(item.food_name_snapshot) || 0;
        dishTotals.set(item.food_name_snapshot, prev + Number(item.quantity || 1));
      }
    }

    const dishesText = Array.from(dishTotals.entries())
      .map(([name, qty]) => `${name} \u00d7${qty}`)
      .join(", ");
    card.querySelector("[data-slot='dish-summary']").textContent = dishesText || "Queued items";

    const tokensText = slotOrders
      .map((o) => {
        const stLabel = getOrderStatusMeta(o.order_status).label;
        return `${o.token_number || "PENDING"} (${stLabel})`;
      })
      .join(" \u2022 ");
    card.querySelector("[data-slot='tokens-summary']").textContent = `Tokens: ${tokensText}`;

    const openLink = card.querySelector("[data-slot='open-queue-link']");
    if (openLink) {
      openLink.href = `admin-orders.html?type=PICKUP&slot=${encodeURIComponent(slotKey)}`;
    }

    const prepSlotBtn = card.querySelector("[data-action='prep-slot']");
    const unstartedOrders = slotOrders.filter((o) =>
      ["ORDER_PLACED", "ORDER_ACCEPTED"].includes(o.order_status)
    );
    if (prepSlotBtn && unstartedOrders.length > 0) {
      prepSlotBtn.hidden = false;
      prepSlotBtn.textContent =
        unstartedOrders.length === 1
          ? "Mark Preparing"
          : `Prep All (${unstartedOrders.length})`;
      prepSlotBtn.addEventListener("click", async () => {
        prepSlotBtn.disabled = true;
        try {
          for (const ord of unstartedOrders) {
            await invokeEdgeFunction(
              "admin-manage-order",
              { action: "update_status", order_id: ord.id, new_status: "PREPARING" },
              true
            );
          }
          showToast(
            "Kitchen Prep Started",
            `${formatPickupSlot(slotKey)} orders moved to Preparing.`,
            "success"
          );
          await onPreparedReload();
        } catch (err) {
          showToast("Prep Update Failed", err.message || "Could not update orders.", "error");
          prepSlotBtn.disabled = false;
        }
      });
    }

    frag.appendChild(card);
  }

  gridEl.replaceChildren(frag);
}

async function loadDashboardData() {
  const supabase = getSupabaseClient();

  try {
    const [metricsRes, ordersRes] = await Promise.all([
      supabase.rpc("get_admin_dashboard_metrics"),
      supabase
        .from("orders")
        .select("*, order_items(*), profiles(full_name, role, roll_number, teacher_id)")
        .not("order_status", "in", "(AWAITING_PAYMENT,PAYMENT_FAILED)")
        .order("created_at", { ascending: false })
        .limit(60),
    ]);

    if (metricsRes.error) throw metricsRes.error;
    if (ordersRes.error) throw ordersRes.error;
    const m = metricsRes.data || {};
    const allOrders = ordersRes.data || [];

    document.getElementById("kpi-total-revenue").textContent = formatCurrency(m.total_revenue || 0);
    document.getElementById("kpi-pending-payments").textContent = formatCurrency(
      m.pending_payments_amount || 0
    );
    const pendingPayCount = Number(m.pending_payments_count || 0);
    document.getElementById("kpi-pending-payments-count").textContent = `${pendingPayCount} COD ${
      pendingPayCount === 1 ? "order" : "orders"
    } awaiting cash`;
    document.getElementById("kpi-todays-orders").textContent = String(m.todays_orders || 0);
    document.getElementById("kpi-total-orders-sub").textContent = `Total lifetime: ${
      m.total_orders || 0
    }`;
    document.getElementById("kpi-pending-orders").textContent = String(m.pending_orders || 0);
    document.getElementById("kpi-completed-orders-sub").textContent = `Completed: ${
      m.completed_orders || 0
    }`;
    document.getElementById("kpi-total-students").textContent = String(m.total_students || 0);
    document.getElementById("kpi-total-teachers").textContent = String(m.total_teachers || 0);
    document.getElementById("kpi-total-food-items").textContent = String(m.total_food_items || 0);
    document.getElementById("kpi-available-food-sub").textContent = `${
      m.available_food_items || 0
    } currently available`;
    document.getElementById("kpi-completed-orders").textContent = String(m.completed_orders || 0);
    document.getElementById("kpi-total-orders").textContent = `Out of ${
      m.total_orders || 0
    } total orders`;

    renderSchedulePrepSection(allOrders, loadDashboardData);
    renderCharts(m.daily_stats || [], m.category_stats || []);

    const tbody = document.getElementById("recent-orders-tbody");
    const frag = document.createDocumentFragment();
    for (const order of allOrders.slice(0, 8)) {
      const row = cloneTemplate("tpl-admin-recent-order");
      const cust = order.profiles || {};
      const orderMeta = getOrderStatusMeta(order.order_status);
      const payMeta = getPaymentStatusMeta(order.payment_status);

      row.querySelector("[data-slot='token']").textContent = order.token_number || "N/A";
      row.querySelector("[data-slot='customer']").textContent = cust.full_name || "Customer";
      row.querySelector("[data-slot='role-id']").textContent =
        cust.role === "teacher"
          ? `Teacher (${cust.teacher_id || "-"})`
          : `Student (${cust.roll_number || "-"})`;

      const typeBadge = row.querySelector("[data-slot='type']");
      typeBadge.textContent = order.order_type === "DELIVERY" ? "Delivery" : "Pickup";
      typeBadge.classList.add(order.order_type === "DELIVERY" ? "badge-accent" : "badge-neutral");

      const schedBadge = row.querySelector("[data-slot='schedule']");
      if (schedBadge) {
        if (order.order_type === "DELIVERY") {
          schedBadge.textContent = "20-Min Delivery";
          schedBadge.className = "badge badge-neutral";
        } else if (order.pickup_slot) {
          schedBadge.textContent = formatPickupSlot(order.pickup_slot);
          schedBadge.className = "badge badge-accent";
        } else {
          schedBadge.textContent = "Immediate";
          schedBadge.className = "badge badge-neutral";
        }
      }

      row.querySelector("[data-slot='total']").textContent = formatCurrency(order.total_amount);

      const payEl = row.querySelector("[data-slot='payment-status']");
      payEl.textContent = payMeta.label;
      payEl.classList.add(payMeta.badge);

      const statusEl = row.querySelector("[data-slot='order-status']");
      statusEl.textContent = orderMeta.label;
      statusEl.classList.add(orderMeta.badge);

      row.querySelector("[data-slot='time']").textContent = formatTime(order.placed_at || order.created_at);
      frag.appendChild(row);
    }
    tbody.replaceChildren(frag);
  } catch (err) {
    console.error("Admin dashboard metrics error:", err);
    showToast("Metrics Error", err.message || "Could not load dashboard metrics.", "error");
  }
}

async function main() {
  const auth = await initAdminPageShell();
  if (!auth) return;

  await loadDashboardData();
  document.getElementById("refresh-metrics-btn")?.addEventListener("click", loadDashboardData);
}

main();
