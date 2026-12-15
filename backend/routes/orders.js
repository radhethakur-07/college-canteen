import { Router } from "express";
import { isValidPickupSlot } from "../lib/security.js";
import { asyncRoute, getSupabaseClients, HttpError, requireCompletedUser } from "../lib/supabaseAdmin.js";

const router = Router();

router.post(
  "/create-order",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin } = getSupabaseClients();
    const { user, profile } = await requireCompletedUser(req, supabaseAdmin);

    const paymentMethod = String(req.body?.payment_method ?? "").toUpperCase();
    const idempotencyKey = String(req.body?.idempotency_key ?? "").trim();
    const specialInstructions = String(req.body?.special_instructions ?? "").trim().slice(0, 300);
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

    if (paymentMethod !== "COD" && paymentMethod !== "RAZORPAY") {
      throw new HttpError(400, "Payment method must be COD or RAZORPAY.");
    }
    if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
      throw new HttpError(400, "Invalid idempotency key.");
    }
    if (rawItems.length === 0) {
      throw new HttpError(400, "Your cart is empty.");
    }

    const mergedMap = new Map();
    for (const entry of rawItems) {
      const id = String(entry?.food_item_id ?? "").trim();
      const qty = Number(entry?.quantity);
      if (!id || !Number.isInteger(qty) || qty < 1 || qty > 20) {
        throw new HttpError(400, "Invalid cart item or quantity (1-20 allowed per item).");
      }
      const nextQty = (mergedMap.get(id) ?? 0) + qty;
      if (nextQty > 20) {
        throw new HttpError(400, "Maximum quantity per item is 20.");
      }
      mergedMap.set(id, nextQty);
    }

    const normalizedItems = Array.from(mergedMap.entries()).map(([food_item_id, quantity]) => ({
      food_item_id,
      quantity,
    }));

    const orderType = profile.role === "teacher" ? "DELIVERY" : "PICKUP";
    let deliveryLocation = null;
    let pickupSlot = null;

    if (orderType === "DELIVERY") {
      deliveryLocation = String(req.body?.delivery_location ?? profile.delivery_location ?? "").trim();
      if (deliveryLocation.length < 2 || deliveryLocation.length > 200) {
        throw new HttpError(
          400,
          "Teachers must provide a campus delivery location (e.g., Block B, Room 204 or CS Staffroom)."
        );
      }

      if (req.body?.save_delivery_location === true) {
        await supabaseAdmin
          .from("profiles")
          .update({ delivery_location: deliveryLocation })
          .eq("id", user.id);
      }
    } else {
      pickupSlot = String(req.body?.pickup_slot ?? "").trim();
      if (!isValidPickupSlot(pickupSlot)) {
        throw new HttpError(
          400,
          "Please select a valid pickup time slot between 6:00 AM and 8:00 PM."
        );
      }
    }

    const { data: existingOrder } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", user.id)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (existingOrder) {
      if (
        existingOrder.payment_method === "RAZORPAY" &&
        existingOrder.order_status === "AWAITING_PAYMENT"
      ) {
        const { data: existingPayment } = await supabaseAdmin
          .from("payments")
          .select("razorpay_order_id, amount")
          .eq("order_id", existingOrder.id)
          .maybeSingle();

        return res.json({
          ok: true,
          deduplicated: true,
          order: existingOrder,
          razorpay: existingPayment?.razorpay_order_id
            ? {
                key_id: process.env.RAZORPAY_KEY_ID,
                order_id: existingPayment.razorpay_order_id,
                amount: Math.round(Number(existingPayment.amount) * 100),
                currency: "INR",
                prefill: {
                  name: profile.full_name,
                  email: profile.email,
                  contact: profile.phone,
                },
              }
            : null,
        });
      }

      return res.json({ ok: true, deduplicated: true, order: existingOrder });
    }

    const itemIds = normalizedItems.map((i) => i.food_item_id);
    const { data: dbItems, error: itemsErr } = await supabaseAdmin
      .from("food_items")
      .select("id, name, price, is_available, is_archived")
      .in("id", itemIds);

    if (itemsErr || !dbItems) {
      throw new HttpError(500, "Failed to verify food catalog prices.");
    }

    const dbMap = new Map(dbItems.map((row) => [row.id, row]));
    let authoritativeSubtotal = 0;

    for (const item of normalizedItems) {
      const dbItem = dbMap.get(item.food_item_id);
      if (!dbItem || dbItem.is_archived) {
        throw new HttpError(404, "One or more selected menu items no longer exist.");
      }
      if (!dbItem.is_available) {
        throw new HttpError(
          409,
          `${dbItem.name} is currently sold out. Please remove it from your cart.`
        );
      }
      authoritativeSubtotal += Number(dbItem.price) * item.quantity;
    }

    authoritativeSubtotal = Math.round(authoritativeSubtotal * 100) / 100;

    let razorpayOrderId = null;
    let razorpayKeyId = null;
    const amountPaise = Math.round(authoritativeSubtotal * 100);

    if (paymentMethod === "RAZORPAY") {
      razorpayKeyId = process.env.RAZORPAY_KEY_ID ?? null;
      const razorpaySecret = process.env.RAZORPAY_KEY_SECRET ?? null;
      if (!razorpayKeyId || !razorpaySecret) {
        throw new HttpError(
          500,
          "Online payments are not configured on the backend (missing Razorpay credentials)."
        );
      }

      const basicAuth = Buffer.from(`${razorpayKeyId}:${razorpaySecret}`).toString("base64");
      const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt: `cb_${idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 34)}`,
          notes: {
            user_id: user.id,
            role: profile.role,
            order_type: orderType,
            ...(pickupSlot ? { pickup_slot: pickupSlot } : {}),
          },
        }),
      });

      const rzpJson = await rzpRes.json();
      if (!rzpRes.ok || !rzpJson?.id) {
        console.error("Razorpay create order error:", rzpRes.status, rzpJson);
        throw new HttpError(
          502,
          rzpJson?.error?.description || "Unable to initiate Razorpay payment order."
        );
      }
      razorpayOrderId = rzpJson.id;
      console.log(
        `Razorpay order created: ${razorpayOrderId} (key: ${razorpayKeyId.slice(0, 14)}..., amount: ${amountPaise})`
      );
    }

    const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc("create_order_atomic", {
      p_user_id: user.id,
      p_order_type: orderType,
      p_payment_method: paymentMethod,
      p_delivery_location: deliveryLocation,
      p_special_instructions: specialInstructions || null,
      p_idempotency_key: idempotencyKey,
      p_items: normalizedItems,
      p_razorpay_order_id: razorpayOrderId,
      p_pickup_slot: pickupSlot,
    });

    if (rpcErr || !rpcResult?.order) {
      console.error("create_order_atomic error:", rpcErr);
      throw new HttpError(400, rpcErr?.message || "Could not create order.");
    }

    const order = rpcResult.order;
    const { data: orderItems } = await supabaseAdmin
      .from("order_items")
      .select("*")
      .eq("order_id", order.id);

    if (paymentMethod === "RAZORPAY") {
      return res.json({
        ok: true,
        order,
        items: orderItems ?? [],
        razorpay: {
          key_id: razorpayKeyId,
          order_id: razorpayOrderId,
          amount: amountPaise,
          currency: "INR",
          name: "CampusBite College Canteen",
          description:
            orderType === "DELIVERY" ? "Faculty Desk Delivery Order" : "Student Counter Pre-Order",
          prefill: {
            name: profile.full_name,
            email: profile.email,
            contact: profile.phone,
          },
        },
      });
    }

    return res.json({
      ok: true,
      order,
      items: orderItems ?? [],
    });
  })
);

export default router;
