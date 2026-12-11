import { Router } from "express";
import { asyncRoute, getSupabaseClients, HttpError, requireCompletedUser } from "../lib/supabaseAdmin.js";
import { hmacSha256Hex, timingSafeEqualHex } from "../lib/security.js";

const router = Router();

router.post(
  "/verify-payment",
  asyncRoute(async (req, res) => {
    const { supabaseAdmin } = getSupabaseClients();
    const { user } = await requireCompletedUser(req, supabaseAdmin);

    const action = String(req.body?.action ?? "verify");
    const razorpayOrderId = String(req.body?.razorpay_order_id ?? "").trim();

    if (!razorpayOrderId) {
      throw new HttpError(400, "Missing Razorpay order ID.");
    }

    const { data: paymentRow, error: payFetchErr } = await supabaseAdmin
      .from("payments")
      .select("*, orders(*)")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();

    if (payFetchErr || !paymentRow) {
      throw new HttpError(404, "Payment transaction record not found.");
    }

    if (paymentRow.user_id !== user.id) {
      throw new HttpError(403, "Unauthorized access to this payment transaction.");
    }

    if (action === "mark_failed") {
      const reason = String(req.body?.reason ?? "Payment cancelled or failed by user");
      const { data: failRes, error: failErr } = await supabaseAdmin.rpc(
        "mark_razorpay_order_failed",
        {
          p_razorpay_order_id: razorpayOrderId,
          p_reason: reason,
          p_raw_payload: req.body?.error_payload ?? null,
        }
      );

      if (failErr) {
        throw new HttpError(500, "Failed to record payment failure.");
      }

      return res.json({ ok: true, order: failRes?.order ?? null });
    }

    const razorpayPaymentId = String(req.body?.razorpay_payment_id ?? "").trim();
    const razorpaySignature = String(req.body?.razorpay_signature ?? "").trim();

    if (!razorpayPaymentId || !razorpaySignature) {
      throw new HttpError(400, "Missing Razorpay payment ID or signature.");
    }

    const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
    const razorpaySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!razorpayKeyId || !razorpaySecret) {
      throw new HttpError(500, "Razorpay backend secrets are not configured.");
    }

    const expectedSignature = hmacSha256Hex(
      razorpaySecret,
      `${razorpayOrderId}|${razorpayPaymentId}`
    );

    if (!timingSafeEqualHex(expectedSignature.toLowerCase(), razorpaySignature.toLowerCase())) {
      await supabaseAdmin.rpc("mark_razorpay_order_failed", {
        p_razorpay_order_id: razorpayOrderId,
        p_reason: "Invalid Razorpay payment signature",
      });
      throw new HttpError(400, "Payment signature verification failed.");
    }

    const basicAuth = Buffer.from(`${razorpayKeyId}:${razorpaySecret}`).toString("base64");
    const rzpPaymentRes = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
      {
        method: "GET",
        headers: { Authorization: `Basic ${basicAuth}` },
      }
    );

    const rzpPayment = await rzpPaymentRes.json();
    if (!rzpPaymentRes.ok || !rzpPayment?.id) {
      throw new HttpError(502, "Unable to verify payment status with Razorpay.");
    }

    const expectedPaise = Math.round(Number(paymentRow.amount) * 100);
    if (rzpPayment.order_id !== razorpayOrderId || Number(rzpPayment.amount) !== expectedPaise) {
      throw new HttpError(400, "Payment order ID or amount mismatch.");
    }

    let finalRzpStatus = String(rzpPayment.status ?? "");
    let finalPayload = rzpPayment;

    if (finalRzpStatus === "authorized") {
      const capRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}/capture`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${basicAuth}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ amount: expectedPaise, currency: "INR" }),
        }
      );
      const capData = await capRes.json();
      if (!capRes.ok || capData?.status !== "captured") {
        throw new HttpError(402, "Payment authorization could not be captured.");
      }
      finalRzpStatus = capData.status;
      finalPayload = capData;
    }

    if (finalRzpStatus !== "captured") {
      await supabaseAdmin.rpc("mark_razorpay_order_failed", {
        p_razorpay_order_id: razorpayOrderId,
        p_reason: `Payment not captured (status: ${finalRzpStatus})`,
        p_raw_payload: finalPayload,
      });
      throw new HttpError(402, `Payment was not completed (status: ${finalRzpStatus}).`);
    }

    const { data: confirmResult, error: confirmErr } = await supabaseAdmin.rpc(
      "confirm_razorpay_order",
      {
        p_razorpay_order_id: razorpayOrderId,
        p_razorpay_payment_id: razorpayPaymentId,
        p_razorpay_signature: razorpaySignature,
        p_raw_payload: finalPayload,
      }
    );

    if (confirmErr || !confirmResult?.order) {
      console.error("confirm_razorpay_order error:", confirmErr);
      throw new HttpError(500, "Payment verified, but order confirmation failed.");
    }

    console.log(
      `Razorpay payment verified & confirmed: payment=${razorpayPaymentId}, order=${razorpayOrderId}, status=${finalRzpStatus}`
    );

    return res.json({
      ok: true,
      order: confirmResult.order,
      already_confirmed: Boolean(confirmResult.already_confirmed),
    });
  })
);

router.post(
  "/razorpay-webhook",
  asyncRoute(async (req, res) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new HttpError(500, "Razorpay webhook secret is not configured.");
    }

    const signature = String(req.headers["x-razorpay-signature"] ?? "").trim();
    if (!signature) {
      throw new HttpError(400, "Missing X-Razorpay-Signature header.");
    }

    const rawBody = typeof req.rawBody === "string" ? req.rawBody : JSON.stringify(req.body || {});
    const expectedSig = hmacSha256Hex(webhookSecret, rawBody);

    if (!timingSafeEqualHex(expectedSig.toLowerCase(), signature.toLowerCase())) {
      throw new HttpError(401, "Invalid webhook signature.");
    }

    const event = req.body && Object.keys(req.body).length > 0 ? req.body : JSON.parse(rawBody);
    const eventType = String(event?.event ?? "");
    const paymentEntity = event?.payload?.payment?.entity ?? null;
    const orderEntity = event?.payload?.order?.entity ?? null;

    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || null;
    const razorpayPaymentId = paymentEntity?.id || null;

    if (!razorpayOrderId) {
      return res.json({ ok: true, ignored: true, reason: "No order_id in event" });
    }

    const { supabaseAdmin } = getSupabaseClients();

    if (eventType === "payment.captured" || eventType === "order.paid") {
      if (!razorpayPaymentId) {
        return res.json({ ok: true, ignored: true, reason: "No payment_id in captured event" });
      }

      const { data, error } = await supabaseAdmin.rpc("confirm_razorpay_order", {
        p_razorpay_order_id: razorpayOrderId,
        p_razorpay_payment_id: razorpayPaymentId,
        p_razorpay_signature: signature,
        p_raw_payload: event,
      });

      if (error) {
        console.error("Webhook confirm_razorpay_order error:", error);
        throw new HttpError(500, "Failed to confirm order from webhook.");
      }

      return res.json({ ok: true, event: eventType, order: data?.order ?? null });
    }

    if (eventType === "payment.failed") {
      const reason =
        paymentEntity?.error_description ||
        paymentEntity?.error_reason ||
        "Payment failed via Razorpay webhook";

      const { data, error } = await supabaseAdmin.rpc("mark_razorpay_order_failed", {
        p_razorpay_order_id: razorpayOrderId,
        p_reason: reason,
        p_raw_payload: event,
      });

      if (error) {
        console.error("Webhook mark_razorpay_order_failed error:", error);
        throw new HttpError(500, "Failed to mark payment failed from webhook.");
      }

      return res.json({ ok: true, event: eventType, order: data?.order ?? null });
    }

    return res.json({ ok: true, ignored: true, event: eventType });
  })
);

export default router;
