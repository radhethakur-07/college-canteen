import { invokeEdgeFunction } from "./supabase.js";

let sdkPromise = null;

/**
 * Loads official Razorpay Checkout script once on demand.
 */
export function loadRazorpaySdk() {
  if (window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) {
        resolve(window.Razorpay);
      } else {
        reject(new Error("Razorpay Checkout SDK did not initialize."));
      }
    };
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("Unable to load Razorpay Checkout script. Check your internet connection."));
    };
    document.head.appendChild(script);
  });

  return sdkPromise;
}

/**
 * Opens Razorpay Checkout modal for a server-created Razorpay order and verifies
 * signature + capture status strictly on the server via verify-payment Edge Function.
 */
export async function launchRazorpayCheckout(razorpayConfig) {
  const RazorpayConstructor = await loadRazorpaySdk();

  return await new Promise((resolve, reject) => {
    let settled = false;

    const options = {
      key: razorpayConfig.key_id,
      amount: razorpayConfig.amount,
      currency: razorpayConfig.currency || "INR",
      name: razorpayConfig.name || "CampusBite College Canteen",
      description: razorpayConfig.description || "Campus Canteen Pre-Order",
      order_id: razorpayConfig.order_id,
      prefill: razorpayConfig.prefill || {},
      theme: {
        color: "#112A24",
      },
      modal: {
        ondismiss: async () => {
          if (settled) return;
          settled = true;
          try {
            await invokeEdgeFunction(
              "verify-payment",
              {
                action: "mark_failed",
                razorpay_order_id: razorpayConfig.order_id,
                reason: "Payment window closed before completion",
              },
              true
            );
          } catch {
            // Non-blocking failure log
          }
          reject(new Error("Payment was cancelled. Your cart items are still saved."));
        },
      },
      handler: async (response) => {
        if (settled) return;
        settled = true;
        try {
          const verified = await invokeEdgeFunction(
            "verify-payment",
            {
              action: "verify",
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            },
            true
          );
          resolve(verified);
        } catch (err) {
          reject(err);
        }
      },
    };

    const rzp = new RazorpayConstructor(options);

    rzp.on("payment.failed", async (resp) => {
      if (settled) return;
      settled = true;
      const reason = resp?.error?.description || resp?.error?.reason || "Payment failed";
      try {
        await invokeEdgeFunction(
          "verify-payment",
          {
            action: "mark_failed",
            razorpay_order_id: razorpayConfig.order_id,
            reason,
            error_payload: resp?.error || null,
          },
          true
        );
      } catch {
        // Non-blocking failure log
      }
      reject(new Error(`Payment failed: ${reason}`));
    });

    rzp.open();
  });
}
