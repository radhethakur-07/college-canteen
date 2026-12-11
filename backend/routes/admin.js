import { Router } from "express";
import { asyncRoute, getSupabaseClients, HttpError, requireAdminUser } from "../lib/supabaseAdmin.js";
import { isValidEmail, normalizeEmail, timingSafeEqualHex } from "../lib/security.js";

const router = Router();

const PICKUP_ALLOWED_STATUSES = new Set([
  "ORDER_PLACED",
  "ORDER_ACCEPTED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "COLLECTED",
  "CANCELLED",
]);

const DELIVERY_ALLOWED_STATUSES = new Set([
  "ORDER_PLACED",
  "ORDER_ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

router.post(
  "/admin-manage-order",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin } = getSupabaseClients();
    const { user: adminUser } = await requireAdminUser(req, supabaseAdmin);

    const action = String(req.body?.action ?? "");
    const orderId = String(req.body?.order_id ?? "").trim();

    if (!orderId) {
      throw new HttpError(400, "Order ID is required.");
    }

    const { data: order, error: fetchErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (fetchErr || !order) {
      throw new HttpError(404, "Order not found.");
    }

    if (action === "update_status") {
      const newStatus = String(req.body?.new_status ?? "").trim();
      const note = String(req.body?.note ?? "").trim().slice(0, 300);

      if (order.order_status === "AWAITING_PAYMENT" || order.order_status === "PAYMENT_FAILED") {
        throw new HttpError(400, "Cannot advance status of an unpaid online order.");
      }

      const allowedSet =
        order.order_type === "DELIVERY" ? DELIVERY_ALLOWED_STATUSES : PICKUP_ALLOWED_STATUSES;

      if (!allowedSet.has(newStatus)) {
        throw new HttpError(
          400,
          `Status "${newStatus}" is not valid for a ${order.order_type} order.`
        );
      }

      if (order.order_status === newStatus) {
        return res.json({ ok: true, order, unchanged: true });
      }

      const updateFields = { order_status: newStatus };

      if (newStatus === "DELIVERED" || newStatus === "COLLECTED") {
        updateFields.delivered_at = order.delivered_at || new Date().toISOString();
      }

      if (
        newStatus === "CANCELLED" &&
        order.payment_method === "COD" &&
        order.payment_status === "PENDING"
      ) {
        updateFields.payment_status = "CANCELLED";
      }

      const { data: updatedOrder, error: updateErr } = await supabaseAdmin
        .from("orders")
        .update(updateFields)
        .eq("id", orderId)
        .select("*")
        .single();

      if (updateErr || !updatedOrder) {
        throw new HttpError(500, "Failed to update order status.");
      }

      await supabaseAdmin.from("order_status_history").insert({
        order_id: orderId,
        previous_status: order.order_status,
        new_status: newStatus,
        changed_by: adminUser.id,
        note: note || `Updated by admin to ${newStatus}`,
      });

      await supabaseAdmin.from("admin_audit_logs").insert({
        admin_id: adminUser.id,
        action: "ORDER_STATUS_UPDATED",
        target_table: "orders",
        target_id: orderId,
        previous_state: { order_status: order.order_status, delivered_at: order.delivered_at },
        new_state: {
          order_status: updatedOrder.order_status,
          delivered_at: updatedOrder.delivered_at,
        },
        notes: note || `Token ${order.token_number ?? orderId}: ${order.order_status} -> ${newStatus}`,
      });

      return res.json({ ok: true, order: updatedOrder });
    }

    if (action === "mark_cod_paid") {
      if (order.payment_method !== "COD") {
        throw new HttpError(
          400,
          "Only Cash on Delivery / Cash at Counter orders can be manually marked paid."
        );
      }
      if (order.order_status === "CANCELLED") {
        throw new HttpError(400, "Cannot collect payment on a cancelled order.");
      }
      if (order.payment_status === "PAID") {
        return res.json({ ok: true, order, unchanged: true });
      }

      const collectedRef = `COD-${order.token_number || order.id.slice(0, 8)}-${Date.now()
        .toString()
        .slice(-4)}`;
      const { data: updatedOrder, error: payUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({
          payment_status: "PAID",
          transaction_id: order.transaction_id || collectedRef,
        })
        .eq("id", orderId)
        .select("*")
        .single();

      if (payUpdateErr || !updatedOrder) {
        throw new HttpError(500, "Failed to update payment collection status.");
      }

      await supabaseAdmin
        .from("payments")
        .update({ payment_status: "PAID" })
        .eq("order_id", orderId);

      await supabaseAdmin.from("admin_audit_logs").insert({
        admin_id: adminUser.id,
        action: "COD_PAYMENT_COLLECTED",
        target_table: "orders",
        target_id: orderId,
        previous_state: { payment_status: order.payment_status },
        new_state: { payment_status: "PAID", transaction_id: updatedOrder.transaction_id },
        notes: `Collected cash payment for token ${order.token_number ?? orderId}`,
      });

      return res.json({ ok: true, order: updatedOrder });
    }

    throw new HttpError(400, "Unsupported admin order action.");
  })
);

router.post(
  "/admin-manage-user",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin } = getSupabaseClients();
    const { user: adminUser } = await requireAdminUser(req, supabaseAdmin);

    const action = String(req.body?.action ?? "");
    const targetUserId = String(req.body?.user_id ?? "").trim();

    if (!targetUserId) {
      throw new HttpError(400, "Target user ID is required.");
    }

    if (targetUserId === adminUser.id) {
      throw new HttpError(400, "You cannot modify your own administrator account status.");
    }

    const { data: targetProfile, error: fetchErr } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .maybeSingle();

    if (fetchErr || !targetProfile) {
      throw new HttpError(404, "User profile not found.");
    }

    if (action === "set_active") {
      const nextActive = Boolean(req.body?.is_active);
      const reason = String(req.body?.reason ?? "").trim().slice(0, 300);

      if (targetProfile.role === "admin" && !nextActive) {
        throw new HttpError(403, "Administrator accounts cannot be deactivated from the user directory.");
      }

      const { data: updatedProfile, error: updateErr } = await supabaseAdmin
        .from("profiles")
        .update({ is_active: nextActive })
        .eq("id", targetUserId)
        .select("*")
        .single();

      if (updateErr || !updatedProfile) {
        throw new HttpError(500, "Failed to update user account status.");
      }

      await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
        ban_duration: nextActive ? "none" : "876000h",
      });

      await supabaseAdmin.from("admin_audit_logs").insert({
        admin_id: adminUser.id,
        action: nextActive ? "USER_REACTIVATED" : "USER_DISABLED",
        target_table: "profiles",
        target_id: targetUserId,
        previous_state: { is_active: targetProfile.is_active },
        new_state: { is_active: nextActive },
        notes: reason || `${nextActive ? "Reactivated" : "Disabled"} user ${targetProfile.email}`,
      });

      return res.json({ ok: true, profile: updatedProfile });
    }

    throw new HttpError(400, "Unsupported user management action.");
  })
);

router.post(
  "/create-admin",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin } = getSupabaseClients();

    const bootstrapSecret = process.env.ADMIN_BOOTSTRAP_SECRET || "";
    const providedSecret = String(req.headers["x-admin-bootstrap-secret"] || "");

    let authorizedActorId = null;
    let authorizedByBootstrap = false;

    if (
      bootstrapSecret.length >= 16 &&
      providedSecret.length === bootstrapSecret.length &&
      timingSafeEqualHex(providedSecret, bootstrapSecret)
    ) {
      authorizedByBootstrap = true;
    } else {
      const { user } = await requireAdminUser(req, supabaseAdmin);
      authorizedActorId = user.id;
    }

    const email = normalizeEmail(req.body?.email ?? "");
    const fullName = String(req.body?.full_name ?? "Canteen Administrator").trim();
    const phone = String(req.body?.phone ?? "9999999999").trim();
    const password = req.body?.password ? String(req.body.password) : null;

    if (!isValidEmail(email)) {
      throw new HttpError(400, "Valid administrator email is required.");
    }
    if (fullName.length < 2) {
      throw new HttpError(400, "Full name is required.");
    }
    if (password && password.length < 8) {
      throw new HttpError(400, "Admin password must be at least 8 characters if provided.");
    }

    const { data: existingAuthId } = await supabaseAdmin.rpc("get_auth_user_id_by_email", {
      p_email: email,
    });

    let userId = existingAuthId ?? null;

    if (!userId) {
      const createPayload = {
        email,
        email_confirm: true,
        app_metadata: { role: "admin", otp_verified: true, has_password: Boolean(password) },
      };
      if (password) createPayload.password = password;
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser(createPayload);
      if (createErr || !created?.user) {
        throw new HttpError(500, "Failed to create admin auth account.");
      }
      userId = created.user.id;
    } else {
      const updatePayload = {
        email_confirm: true,
        ban_duration: "none",
        app_metadata: { role: "admin", otp_verified: true, has_password: Boolean(password) },
      };
      if (password) updatePayload.password = password;
      await supabaseAdmin.auth.admin.updateUserById(userId, updatePayload);
    }

    const { data: savedAdmin, error: upsertErr } = await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: userId,
          role: "admin",
          full_name: fullName,
          email,
          phone,
          roll_number: null,
          course: null,
          division: null,
          semester: null,
          teacher_id: null,
          delivery_location: null,
          profile_completed: true,
          is_active: true,
        },
        { onConflict: "id" }
      )
      .select("*")
      .single();

    if (upsertErr || !savedAdmin) {
      throw new HttpError(500, "Failed to provision administrator profile.");
    }

    await supabaseAdmin.from("admin_audit_logs").insert({
      admin_id: authorizedActorId || userId,
      action: authorizedByBootstrap ? "ADMIN_BOOTSTRAPPED" : "ADMIN_PROVISIONED",
      target_table: "profiles",
      target_id: userId,
      new_state: { email, role: "admin" },
      notes: `Admin account provisioned for ${email}`,
    });

    return res.json({ ok: true, admin: savedAdmin });
  })
);

export default router;
