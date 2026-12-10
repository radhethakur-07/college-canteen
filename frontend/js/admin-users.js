import { getSupabaseClient, invokeEdgeFunction } from "./supabase.js";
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

async function initAdminUsersPage() {
  const auth = await initAdminPageShell();
  if (!auth) return;

  const supabase = getSupabaseClient();
  const tbody = document.getElementById("users-tbody");
  const emptyState = document.getElementById("users-empty-state");
  const countBadge = document.getElementById("users-count-badge");
  const searchInput = document.getElementById("users-search-input");
  const roleFilter = document.getElementById("users-role-filter");
  const statusFilter = document.getElementById("users-status-filter");

  const detailDialog = document.getElementById("user-detail-dialog");
  document.getElementById("close-user-detail-btn")?.addEventListener("click", () => detailDialog?.close());
  document.getElementById("done-user-detail-btn")?.addEventListener("click", () => detailDialog?.close());

  let usersList = [];

  async function fetchUsers() {
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .in("role", ["student", "teacher"])
      .order("created_at", { ascending: false });

    if (error) throw error;
    usersList = data || [];
  }

  async function openUserDetailModal(userProfile) {
    document.getElementById("detail-user-name").textContent = userProfile.full_name;
    document.getElementById("detail-user-role").textContent =
      userProfile.role === "teacher" ? "Teacher" : "Student";
    document.getElementById("detail-user-email").textContent = userProfile.email;
    document.getElementById("detail-user-phone").textContent = userProfile.phone;
    document.getElementById("detail-user-idcode").textContent =
      userProfile.role === "teacher" ? userProfile.teacher_id || "—" : userProfile.roll_number || "—";
    document.getElementById("detail-user-extra").textContent =
      userProfile.role === "teacher"
        ? userProfile.delivery_location || "No default delivery room set"
        : `${userProfile.course || "-"} \u2022 Div ${userProfile.division || "-"} \u2022 ${userProfile.semester || "-"}`;

    const ordersTbody = document.getElementById("user-orders-tbody");
    const ordersEmpty = document.getElementById("user-orders-empty");
    ordersTbody.replaceChildren();
    ordersEmpty.hidden = true;

    detailDialog.showModal();

    const { data: userOrders } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", userProfile.id)
      .not("order_status", "in", "(AWAITING_PAYMENT,PAYMENT_FAILED)")
      .order("created_at", { ascending: false })
      .limit(25);

    if (!userOrders || userOrders.length === 0) {
      ordersEmpty.hidden = false;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const o of userOrders) {
      const row = cloneTemplate("tpl-user-order-mini");
      row.querySelector("[data-slot='token']").textContent = o.token_number || "—";
      row.querySelector("[data-slot='date']").textContent = formatDateTime(o.placed_at || o.created_at);
      row.querySelector("[data-slot='total']").textContent = formatCurrency(o.total_amount);

      const payMeta = getPaymentStatusMeta(o.payment_status);
      const payBadge = row.querySelector("[data-slot='payment']");
      payBadge.textContent = payMeta.label;
      payBadge.classList.add(payMeta.badge);

      const stMeta = getOrderStatusMeta(o.order_status);
      const stBadge = row.querySelector("[data-slot='status']");
      stBadge.textContent = stMeta.label;
      stBadge.classList.add(stMeta.badge);

      frag.appendChild(row);
    }
    ordersTbody.replaceChildren(frag);
  }

  function renderUsers() {
    const q = String(searchInput?.value || "").trim().toLowerCase();
    const roleVal = roleFilter?.value || "all";
    const statusVal = statusFilter?.value || "all";

    const filtered = usersList.filter((u) => {
      if (roleVal !== "all" && u.role !== roleVal) return false;
      if (statusVal === "active" && !u.is_active) return false;
      if (statusVal === "disabled" && u.is_active) return false;
      if (q) {
        const hay = `${u.full_name} ${u.email} ${u.phone} ${u.roll_number || ""} ${u.teacher_id || ""} ${u.course || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    countBadge.textContent = `${filtered.length} user${filtered.length === 1 ? "" : "s"}`;

    if (filtered.length === 0) {
      tbody.replaceChildren();
      emptyState.hidden = false;
      return;
    }

    emptyState.hidden = true;
    const frag = document.createDocumentFragment();
    for (const u of filtered) {
      const row = cloneTemplate("tpl-admin-user-row");
      row.querySelector("[data-slot='name']").textContent = u.full_name;

      const roleBadge = row.querySelector("[data-slot='role']");
      roleBadge.textContent = u.role === "teacher" ? "Teacher" : "Student";
      roleBadge.classList.add(u.role === "teacher" ? "badge-accent" : "badge-pine");

      row.querySelector("[data-slot='id-code']").textContent =
        u.role === "teacher" ? u.teacher_id || "—" : u.roll_number || "—";
      row.querySelector("[data-slot='dept-info']").textContent =
        u.role === "teacher"
          ? u.delivery_location || "No location saved"
          : `${u.course || "-"} | Div ${u.division || "-"} | ${u.semester || "-"}`;
      row.querySelector("[data-slot='phone']").textContent = u.phone;
      row.querySelector("[data-slot='email']").textContent = u.email;

      const statusBadge = row.querySelector("[data-slot='status']");
      statusBadge.textContent = u.is_active ? "Active" : "Disabled";
      statusBadge.classList.add(u.is_active ? "badge-success" : "badge-danger");

      row.querySelector("[data-action='view-user']").addEventListener("click", () => {
        openUserDetailModal(u);
      });

      const toggleBtn = row.querySelector("[data-action='toggle-active']");
      toggleBtn.textContent = u.is_active ? "Disable" : "Reactivate";
      toggleBtn.classList.add(u.is_active ? "btn-danger" : "btn-pine");
      toggleBtn.addEventListener("click", async () => {
        const nextActive = !u.is_active;
        const ok = await confirmAction({
          title: nextActive ? "Reactivate Account?" : "Disable Account?",
          message: nextActive
            ? `Allow ${u.full_name} (${u.email}) to sign in and place canteen orders again?`
            : `Block ${u.full_name} (${u.email}) from signing in or placing orders?`,
          confirmLabel: nextActive ? "Reactivate" : "Disable Account",
          danger: !nextActive,
        });
        if (!ok) return;

        toggleBtn.disabled = true;
        try {
          const res = await invokeEdgeFunction(
            "admin-manage-user",
            { action: "set_active", user_id: u.id, is_active: nextActive },
            true
          );
          const idx = usersList.findIndex((item) => item.id === u.id);
          if (idx >= 0 && res.profile) usersList[idx] = res.profile;
          renderUsers();
          showToast(
            nextActive ? "Account Reactivated" : "Account Disabled",
            `${u.full_name} status updated.`,
            "success"
          );
        } catch (err) {
          showToast("Action Failed", err.message, "error");
        } finally {
          toggleBtn.disabled = false;
        }
      });

      frag.appendChild(row);
    }
    tbody.replaceChildren(frag);
  }

  try {
    await fetchUsers();
    renderUsers();
  } catch (err) {
    showToast("Load Failed", err.message || "Could not load users.", "error");
  }

  searchInput?.addEventListener("input", renderUsers);
  roleFilter?.addEventListener("change", renderUsers);
  statusFilter?.addEventListener("change", renderUsers);
}

initAdminUsersPage();
