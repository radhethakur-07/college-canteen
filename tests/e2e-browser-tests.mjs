import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const artifactsDir = path.join(__dirname, "artifacts");
fs.mkdirSync(artifactsDir, { recursive: true });

const CHROME_PATH = fs.existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe")
  ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
  : "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

/* ============================================================================
   1. In-Memory Test Backend (Simulates Supabase Auth, PostgREST, Edge & Razorpay)
   ============================================================================ */
function createTestBackendState() {
  let tokenCounter = 100;
  const users = new Map(); // id -> auth user
  const profiles = new Map(); // id -> profile row
  const activeSessions = new Map(); // sid -> userId
  const otps = []; // { id, email, purpose, intended_role, code, expiresAt, consumed, invalidated, attempts }
  const categories = [
    { id: "cat-1", name: "Breakfast", slug: "breakfast", display_order: 1, is_active: true },
    { id: "cat-2", name: "Snacks", slug: "snacks", display_order: 2, is_active: true },
    { id: "cat-3", name: "Fast Food", slug: "fast-food", display_order: 3, is_active: true },
    { id: "cat-4", name: "Beverages", slug: "beverages", display_order: 4, is_active: true },
    { id: "cat-5", name: "Meals", slug: "meals", display_order: 5, is_active: true },
    { id: "cat-6", name: "Desserts", slug: "desserts", display_order: 6, is_active: true },
  ];
  const foodItems = [
    {
      id: "food-1",
      name: "Crispy Masala Dosa",
      description: "Golden fermented crepe with potato masala, chutney, and sambar.",
      category_id: "cat-1",
      price: 65,
      image_url: "assets/images/food-masala-dosa.jpg",
      prep_time_minutes: 8,
      is_veg: true,
      is_featured: true,
      is_available: true,
      is_archived: false,
      created_at: new Date().toISOString(),
    },
    {
      id: "food-2",
      name: "Paneer Tikka Kathi Roll",
      description: "Grilled paneer tikka wrapped in laccha paratha.",
      category_id: "cat-3",
      price: 95,
      image_url: "assets/images/food-paneer-roll.jpg",
      prep_time_minutes: 10,
      is_veg: true,
      is_featured: true,
      is_available: true,
      is_archived: false,
      created_at: new Date().toISOString(),
    },
    {
      id: "food-3",
      name: "Punjabi Samosa Platter",
      description: "Crispy golden samosas with mint and tamarind chutneys.",
      category_id: "cat-2",
      price: 30,
      image_url: "assets/images/food-samosa-platter.jpg",
      prep_time_minutes: 4,
      is_veg: true,
      is_featured: false,
      is_available: false, // Intentionally sold out for testing!
      is_archived: false,
      created_at: new Date().toISOString(),
    },
    {
      id: "food-4",
      name: "Campus Cold Coffee",
      description: "Chilled espresso cold coffee frappe.",
      category_id: "cat-4",
      price: 55,
      image_url: "assets/images/food-cold-coffee.jpg",
      prep_time_minutes: 4,
      is_veg: true,
      is_featured: true,
      is_available: true,
      is_archived: false,
      created_at: new Date().toISOString(),
    },
  ];
  const carts = new Map(); // user_id -> { id, user_id }
  const cartItems = []; // { id, cart_id, food_item_id, quantity }
  const orders = [];
  const orderItems = [];
  const payments = [];
  const statusHistory = [];
  const auditLogs = [];

  // Seed one secure Admin account (simulating create-admin bootstrap)
  const adminId = "admin-uuid-0001";
  users.set(adminId, { id: adminId, email: "admin@college.edu", app_metadata: { role: "admin" } });
  profiles.set(adminId, {
    id: adminId,
    role: "admin",
    full_name: "Campus Canteen Admin",
    email: "admin@college.edu",
    phone: "9999999999",
    roll_number: null,
    course: null,
    division: null,
    semester: null,
    teacher_id: null,
    delivery_location: null,
    profile_completed: true,
    is_active: true,
    created_at: new Date().toISOString(),
  });

  function makeJwt(userId) {
    const sid = crypto.randomUUID();
    activeSessions.set(sid, userId);
    const payload = Buffer.from(
      JSON.stringify({ sub: userId, sid, role: "authenticated", exp: 9999999999 })
    ).toString("base64url");
    return `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.test_sig`;
  }

  function revokeUserSessions(userId) {
    for (const [sid, uid] of activeSessions.entries()) {
      if (uid === userId) activeSessions.delete(sid);
    }
  }

  function decodeUserFromReq(req) {
    const auth = req.headers.authorization || "";
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (!token || !token.includes(".")) return null;
    try {
      const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
      if (!p.sid || activeSessions.get(p.sid) !== p.sub) return null;
      return users.get(p.sub) || null;
    } catch {
      return null;
    }
  }

  return {
    users,
    profiles,
    activeSessions,
    otps,
    categories,
    foodItems,
    carts,
    cartItems,
    orders,
    orderItems,
    payments,
    statusHistory,
    auditLogs,
    nextToken: () => `C${++tokenCounter}`,
    makeJwt,
    revokeUserSessions,
    decodeUserFromReq,
  };
}

function startServers(backend) {
  const staticServer = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/index.html";
    const full = path.resolve(frontendDir, `.${rel}`);
    if (!full.startsWith(frontendDir) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  });

  const apiServer = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Headers",
      req.headers["access-control-request-headers"] || "authorization, x-client-info, apikey, content-type, accept, prefer, x-supabase-api-version"
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "content-range");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : {};

    const send = (status, data, extraHeaders = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...extraHeaders });
      res.end(JSON.stringify(data));
    };

    const user = backend.decodeUserFromReq(req);
    const profile = user ? backend.profiles.get(user.id) || null : null;

    // Auth endpoints used by supabase-js v2
    if (reqUrl.pathname === "/auth/v1/user") {
      if (!user) return send(401, { error: "Unauthorized" });
      return send(200, user);
    }
    if (reqUrl.pathname === "/auth/v1/logout") {
      if (user) backend.revokeUserSessions(user.id);
      return send(204, {});
    }

    // Backend API endpoints (/api/* and /functions/v1/*)
    if (reqUrl.pathname.startsWith("/api/") || reqUrl.pathname.startsWith("/functions/v1/")) {
      const fn = reqUrl.pathname.replace(/^\/(api|functions\/v1)\//, "");

      if (fn === "send-otp") {
        const email = String(body.email || "").trim().toLowerCase();
        const purpose = body.purpose;
        const role = body.role;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return send(400, { error: "Please enter a valid email address." });
        if (purpose === "register" && role !== "student" && role !== "teacher") {
          return send(403, { error: "Public registration is only available for Students and Teachers." });
        }
        const existing = [...backend.profiles.values()].find((p) => p.email === email);
        if (purpose === "register" && existing?.profile_completed) {
          return send(409, { error: "An account with this email already exists." });
        }
        if (purpose === "login" && (!existing || !existing.profile_completed)) {
          return send(404, { error: "No verified account found for this email." });
        }
        if (purpose === "login" && !existing.is_active) {
          return send(403, { error: "This account has been disabled by the canteen administrator." });
        }
        const code = String(Math.floor(100000 + Math.random() * 900000));
        backend.otps.forEach((o) => {
          if (o.email === email && o.purpose === purpose && !o.consumed) o.invalidated = true;
        });
        backend.otps.push({
          id: crypto.randomUUID(),
          email,
          purpose,
          intended_role: purpose === "register" ? role : existing.role,
          code,
          expiresAt: Date.now() + 300_000,
          consumed: false,
          invalidated: false,
          attempts: 0,
        });
        return send(200, { ok: true, masked_email: email, cooldown_seconds: 45, expires_in_seconds: 300 });
      }

      if (fn === "verify-otp") {
        const email = String(body.email || "").trim().toLowerCase();
        const otp = String(body.otp || "").trim();
        const purpose = body.purpose;
        const rec = [...backend.otps].reverse().find((o) => o.email === email && o.purpose === purpose && !o.invalidated && !o.consumed);
        if (!rec) return send(400, { error: "No active verification code found." });
        if (rec.expiresAt < Date.now()) {
          rec.invalidated = true;
          return send(400, { error: "This OTP has expired after 5 minutes. Please request a new code." });
        }
        if (rec.code !== otp) {
          rec.attempts += 1;
          return send(400, { error: `Invalid OTP. ${Math.max(0, 5 - rec.attempts)} attempts remaining.` });
        }
        rec.consumed = true;
        let authUser = [...backend.users.values()].find((u) => u.email === email);
        if (!authUser) {
          const id = crypto.randomUUID();
          authUser = { id, email, app_metadata: { intended_role: rec.intended_role, otp_verified: true } };
          backend.users.set(id, authUser);
        } else {
          authUser.app_metadata = { ...authUser.app_metadata, intended_role: rec.intended_role };
        }
        const prof = backend.profiles.get(authUser.id) || null;
        if (prof && !prof.is_active) return send(403, { error: "Your account has been disabled." });
        return send(200, {
          ok: true,
          session: {
            access_token: backend.makeJwt(authUser.id),
            refresh_token: "test_refresh_token",
            expires_in: 3600,
            token_type: "bearer",
          },
          user: authUser,
          profile: prof,
          needs_profile_completion: !prof || !prof.profile_completed,
          intended_role: prof?.role || rec.intended_role,
        });
      }

      if (fn === "login-password") {
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !password) {
          return send(400, { error: "Please enter both your email address and password." });
        }
        const authUser = [...backend.users.values()].find((u) => u.email === email);
        if (!authUser || !authUser.password || authUser.password !== password) {
          return send(401, { error: "Invalid email or password. Use 'Login with OTP' if you haven't set a password yet." });
        }
        const prof = backend.profiles.get(authUser.id) || null;
        if (!prof || !prof.profile_completed) {
          return send(403, { error: "Registration is incomplete. Please register with OTP first." });
        }
        if (!prof.is_active) {
          return send(403, { error: "Your account has been disabled by the canteen administrator." });
        }
        return send(200, {
          ok: true,
          session: {
            access_token: backend.makeJwt(authUser.id),
            refresh_token: "test_refresh_token",
            expires_in: 3600,
            token_type: "bearer",
          },
          user: authUser,
          profile: prof,
          needs_profile_completion: false,
          intended_role: prof.role,
        });
      }

      if (fn === "set-password") {
        if (!user) return send(401, { error: "Invalid or expired session. Please sign in again." });
        const password = String(body.password || "");
        if (password.length < 8) return send(400, { error: "Password must be at least 8 characters." });
        user.password = password;
        backend.revokeUserSessions(user.id);
        return send(200, {
          ok: true,
          session: {
            access_token: backend.makeJwt(user.id),
            refresh_token: "test_refresh_token_pw_updated",
            expires_in: 3600,
            token_type: "bearer",
          },
          user,
        });
      }

      if (fn === "complete-profile") {
        if (!user) return send(401, { error: "Invalid or expired session. Please sign in again." });
        const role = user.app_metadata?.intended_role;
        if (role !== "student" && role !== "teacher") return send(403, { error: "Unauthorized role" });
        const password = String(body.password || "");
        if (password.length < 8) return send(400, { error: "Please choose a password with at least 8 characters." });
        if (role === "student") {
          const dupRoll = [...backend.profiles.values()].find(
            (p) => p.roll_number && p.roll_number.toLowerCase() === String(body.roll_number).trim().toLowerCase() && p.id !== user.id
          );
          if (dupRoll) return send(409, { error: "This Roll Number is already registered to another student." });
        } else {
          const dupTeacher = [...backend.profiles.values()].find(
            (p) => p.teacher_id && p.teacher_id.toLowerCase() === String(body.teacher_id).trim().toLowerCase() && p.id !== user.id
          );
          if (dupTeacher) return send(409, { error: "This Teacher ID is already registered to another faculty member." });
        }
        user.password = password;
        // Simulate real Supabase GoTrue behavior: password update revokes old session!
        backend.revokeUserSessions(user.id);
        const saved = {
          id: user.id,
          role,
          full_name: body.full_name,
          email: user.email,
          phone: body.phone,
          roll_number: role === "student" ? String(body.roll_number).toUpperCase() : null,
          course: role === "student" ? body.course : null,
          division: role === "student" ? String(body.division).toUpperCase() : null,
          semester: role === "student" ? body.semester : null,
          teacher_id: role === "teacher" ? String(body.teacher_id).toUpperCase() : null,
          delivery_location: role === "teacher" ? body.delivery_location || null : null,
          profile_completed: true,
          is_active: true,
          created_at: new Date().toISOString(),
        };
        backend.profiles.set(user.id, saved);
        return send(200, {
          ok: true,
          profile: saved,
          session: {
            access_token: backend.makeJwt(user.id),
            refresh_token: "test_refresh_token_post_pw",
            expires_in: 3600,
            token_type: "bearer",
          },
          user,
        });
      }

      if (fn === "create-order") {
        if (!profile) return send(401, { error: "Invalid or expired session. Please sign in again." });
        const existing = backend.orders.find((o) => o.user_id === user.id && o.idempotency_key === body.idempotency_key);
        if (existing) return send(200, { ok: true, deduplicated: true, order: existing });

        let subtotal = 0;
        const resolvedItems = [];
        for (const reqItem of body.items || []) {
          const f = backend.foodItems.find((fi) => fi.id === reqItem.food_item_id && !fi.is_archived);
          if (!f) return send(404, { error: "Food item not found" });
          if (!f.is_available) return send(409, { error: `${f.name} is sold out.` });
          const lineSub = f.price * reqItem.quantity;
          subtotal += lineSub;
          resolvedItems.push({
            id: crypto.randomUUID(),
            food_item_id: f.id,
            food_name_snapshot: f.name,
            unit_price_snapshot: f.price,
            quantity: reqItem.quantity,
            subtotal: lineSub,
          });
        }
        const orderType = profile.role === "teacher" ? "DELIVERY" : "PICKUP";
        const validPickupSlot =
          typeof body.pickup_slot === "string" &&
          /^(0[6-9]|1[0-9]):(00|30)-(0[6-9]|1[0-9]|20):(00|30)$/.test(body.pickup_slot.trim()) &&
          body.pickup_slot.trim() !== "20:00-20:30";
        if (orderType === "PICKUP" && !validPickupSlot) {
          return send(400, { error: "Please select a valid pickup time slot between 6:00 AM and 8:00 PM." });
        }
        if (orderType === "DELIVERY" && (!body.delivery_location || body.delivery_location.trim().length < 2)) {
          return send(400, { error: "Delivery location required for teachers." });
        }
        if (orderType === "DELIVERY" && body.save_delivery_location) {
          profile.delivery_location = body.delivery_location;
        }
        const nowIso = new Date().toISOString();
        const isCod = body.payment_method === "COD";
        const order = {
          id: crypto.randomUUID(),
          token_number: isCod ? backend.nextToken() : null,
          user_id: user.id,
          order_type: orderType,
          subtotal,
          platform_fee: 0,
          total_amount: subtotal,
          payment_method: body.payment_method,
          payment_status: "PENDING",
          order_status: isCod ? "ORDER_PLACED" : "AWAITING_PAYMENT",
          transaction_id: null,
          delivery_location: orderType === "DELIVERY" ? body.delivery_location : null,
          pickup_slot: orderType === "PICKUP" ? body.pickup_slot.trim() : null,
          special_instructions: body.special_instructions || null,
          idempotency_key: body.idempotency_key,
          placed_at: isCod ? nowIso : null,
          estimated_delivery_at: isCod && orderType === "DELIVERY" ? new Date(Date.now() + 20 * 60_000).toISOString() : null,
          delivered_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };
        backend.orders.push(order);
        resolvedItems.forEach((ri) => backend.orderItems.push({ ...ri, order_id: order.id }));
        backend.statusHistory.push({
          id: crypto.randomUUID(),
          order_id: order.id,
          previous_status: null,
          new_status: order.order_status,
          changed_by: user.id,
          note: "Order created",
          created_at: nowIso,
        });

        if (isCod) {
          // clear DB cart
          const c = backend.carts.get(user.id);
          if (c) {
            for (let i = backend.cartItems.length - 1; i >= 0; i--) {
              if (backend.cartItems[i].cart_id === c.id) backend.cartItems.splice(i, 1);
            }
          }
          return send(200, { ok: true, order, items: resolvedItems });
        }

        const rzpOrderId = `order_test_${Date.now()}`;
        backend.payments.push({
          id: crypto.randomUUID(),
          order_id: order.id,
          user_id: user.id,
          razorpay_order_id: rzpOrderId,
          amount: subtotal,
          payment_status: "CREATED",
        });
        return send(200, {
          ok: true,
          order,
          items: resolvedItems,
          razorpay: {
            key_id: "rzp_test_key123",
            order_id: rzpOrderId,
            amount: Math.round(subtotal * 100),
            currency: "INR",
            prefill: { name: profile.full_name, email: profile.email, contact: profile.phone },
          },
        });
      }

      if (fn === "verify-payment") {
        if (!profile) return send(401, { error: "Unauthorized" });
        const pay = backend.payments.find((p) => p.razorpay_order_id === body.razorpay_order_id);
        if (!pay) return send(404, { error: "Payment not found" });
        const order = backend.orders.find((o) => o.id === pay.order_id);
        if (body.action === "mark_failed") {
          order.payment_status = "FAILED";
          order.order_status = "PAYMENT_FAILED";
          pay.payment_status = "FAILED";
          return send(200, { ok: true, order });
        }
        if (body.razorpay_signature === "bad_signature") {
          order.payment_status = "FAILED";
          order.order_status = "PAYMENT_FAILED";
          return send(400, { error: "Payment signature verification failed." });
        }
        const nowIso = new Date().toISOString();
        order.token_number = order.token_number || backend.nextToken();
        order.payment_status = "PAID";
        order.order_status = "ORDER_PLACED";
        order.transaction_id = body.razorpay_payment_id;
        order.placed_at = nowIso;
        if (order.order_type === "DELIVERY") {
          order.estimated_delivery_at = new Date(Date.now() + 20 * 60_000).toISOString();
        }
        pay.payment_status = "CAPTURED";
        backend.statusHistory.push({
          id: crypto.randomUUID(),
          order_id: order.id,
          previous_status: "AWAITING_PAYMENT",
          new_status: "ORDER_PLACED",
          changed_by: user.id,
          note: "Razorpay verified",
          created_at: nowIso,
        });
        const c = backend.carts.get(user.id);
        if (c) {
          for (let i = backend.cartItems.length - 1; i >= 0; i--) {
            if (backend.cartItems[i].cart_id === c.id) backend.cartItems.splice(i, 1);
          }
        }
        return send(200, { ok: true, order });
      }

      if (fn === "admin-manage-order") {
        if (!profile || profile.role !== "admin") return send(403, { error: "Administrator access required." });
        const order = backend.orders.find((o) => o.id === body.order_id);
        if (!order) return send(404, { error: "Order not found" });
        if (body.action === "update_status") {
          const prev = order.order_status;
          order.order_status = body.new_status;
          order.updated_at = new Date().toISOString();
          if (body.new_status === "DELIVERED" || body.new_status === "COLLECTED") {
            order.delivered_at = order.updated_at;
          }
          backend.statusHistory.push({
            id: crypto.randomUUID(),
            order_id: order.id,
            previous_status: prev,
            new_status: body.new_status,
            changed_by: user.id,
            note: `Updated by admin`,
            created_at: order.updated_at,
          });
          backend.auditLogs.unshift({
            id: crypto.randomUUID(),
            admin_id: user.id,
            action: "ORDER_STATUS_UPDATED",
            target_table: "orders",
            target_id: order.id,
            notes: `Token ${order.token_number}: ${prev} -> ${body.new_status}`,
            created_at: order.updated_at,
          });
          return send(200, { ok: true, order });
        }
        if (body.action === "mark_cod_paid") {
          order.payment_status = "PAID";
          order.transaction_id = `COD-${order.token_number}`;
          backend.auditLogs.unshift({
            id: crypto.randomUUID(),
            admin_id: user.id,
            action: "COD_PAYMENT_COLLECTED",
            target_table: "orders",
            target_id: order.id,
            notes: `Collected cash for ${order.token_number}`,
            created_at: new Date().toISOString(),
          });
          return send(200, { ok: true, order });
        }
      }

      if (fn === "admin-manage-user") {
        if (!profile || profile.role !== "admin") return send(403, { error: "Administrator access required." });
        const target = backend.profiles.get(body.user_id);
        if (!target) return send(404, { error: "User not found" });
        target.is_active = Boolean(body.is_active);
        backend.auditLogs.unshift({
          id: crypto.randomUUID(),
          admin_id: user.id,
          action: target.is_active ? "USER_REACTIVATED" : "USER_DISABLED",
          target_table: "profiles",
          target_id: target.id,
          notes: `${target.is_active ? "Reactivated" : "Disabled"} ${target.email}`,
          created_at: new Date().toISOString(),
        });
        return send(200, { ok: true, profile: target });
      }
    }

    // RPC endpoints
    if (reqUrl.pathname === "/rest/v1/rpc/get_server_now") {
      return send(200, new Date().toISOString());
    }
    if (reqUrl.pathname === "/rest/v1/rpc/get_admin_dashboard_metrics") {
      if (!profile || profile.role !== "admin") return send(403, { error: "Forbidden" });
      const activeOrders = backend.orders.filter((o) => !["AWAITING_PAYMENT", "PAYMENT_FAILED"].includes(o.order_status));
      const paidOrders = activeOrders.filter((o) => o.payment_status === "PAID" && o.order_status !== "CANCELLED");
      const pendingPay = activeOrders.filter((o) => o.payment_status === "PENDING" && o.order_status !== "CANCELLED");
      return send(200, {
        total_students: [...backend.profiles.values()].filter((p) => p.role === "student").length,
        total_teachers: [...backend.profiles.values()].filter((p) => p.role === "teacher").length,
        total_food_items: backend.foodItems.filter((f) => !f.is_archived).length,
        available_food_items: backend.foodItems.filter((f) => !f.is_archived && f.is_available).length,
        total_orders: activeOrders.length,
        todays_orders: activeOrders.length,
        pending_orders: activeOrders.filter((o) => !["COLLECTED", "DELIVERED", "CANCELLED"].includes(o.order_status)).length,
        completed_orders: activeOrders.filter((o) => ["COLLECTED", "DELIVERED"].includes(o.order_status)).length,
        total_revenue: paidOrders.reduce((s, o) => s + o.total_amount, 0),
        pending_payments_amount: pendingPay.reduce((s, o) => s + o.total_amount, 0),
        pending_payments_count: pendingPay.length,
        daily_stats: [{ day_date: "2026-12-10", label: "10 Dec", orders_count: activeOrders.length, revenue: paidOrders.reduce((s, o) => s + o.total_amount, 0) }],
        category_stats: backend.categories.map((c) => ({ category_name: c.name, items_sold: 1, revenue: 50 })),
      });
    }

    // PostgREST table handlers
    if (reqUrl.pathname.startsWith("/rest/v1/")) {
      const table = reqUrl.pathname.replace("/rest/v1/", "");
      const isSingle = (req.headers.accept || "").includes("vnd.pgrst.object+json");
      const sp = reqUrl.searchParams;

      const applyEqFilters = (rows) => {
        let out = [...rows];
        for (const [k, v] of sp.entries()) {
          if (k === "select" || k === "order" || k === "limit" || k === "offset") continue;
          if (v.startsWith("eq.")) {
            const val = v.slice(3);
            out = out.filter((r) => String(r[k]) === val);
          } else if (v.startsWith("in.(")) {
            const set = new Set(v.slice(4, -1).split(","));
            out = out.filter((r) => set.has(String(r[k])));
          } else if (v.startsWith("not.in.(")) {
            const set = new Set(v.slice(8, -1).split(","));
            out = out.filter((r) => !set.has(String(r[k])));
          }
        }
        return out;
      };

      if (table === "profiles") {
        if (req.method === "GET") {
          let rows = [...backend.profiles.values()];
          if (profile?.role !== "admin") rows = rows.filter((r) => r.id === user?.id);
          rows = applyEqFilters(rows);
          return send(200, isSingle ? rows[0] || null : rows);
        }
        if (req.method === "PATCH") {
          const targetId = (sp.get("id") || "").replace("eq.", "");
          const row = backend.profiles.get(targetId);
          if (!row || (row.id !== user?.id && profile?.role !== "admin")) return send(403, { error: "Forbidden" });
          // Guard immutable role
          if (body.role && body.role !== row.role) return send(403, { error: "Forbidden: role immutable" });
          Object.assign(row, {
            full_name: body.full_name ?? row.full_name,
            phone: body.phone ?? row.phone,
            course: body.course ?? row.course,
            division: body.division ?? row.division,
            semester: body.semester ?? row.semester,
            delivery_location: body.delivery_location !== undefined ? body.delivery_location : row.delivery_location,
          });
          return send(200, isSingle ? row : [row]);
        }
      }

      if (table === "food_categories") {
        const rows = applyEqFilters(backend.categories);
        return send(200, isSingle ? rows[0] || null : rows);
      }

      if (table === "food_items") {
        if (req.method === "GET") {
          let rows = applyEqFilters(backend.foodItems).map((fi) => ({
            ...fi,
            food_categories: backend.categories.find((c) => c.id === fi.category_id) || null,
          }));
          return send(200, isSingle ? rows[0] || null : rows);
        }
        if (!profile || profile.role !== "admin") return send(403, { error: "Admin only" });
        if (req.method === "POST") {
          const newItem = { id: crypto.randomUUID(), is_archived: false, created_at: new Date().toISOString(), ...body };
          backend.foodItems.push(newItem);
          return send(201, isSingle ? newItem : [newItem]);
        }
        if (req.method === "PATCH") {
          const id = (sp.get("id") || "").replace("eq.", "");
          const item = backend.foodItems.find((fi) => fi.id === id);
          if (item) Object.assign(item, body);
          return send(200, isSingle ? item : [item]);
        }
        if (req.method === "DELETE") {
          const id = (sp.get("id") || "").replace("eq.", "");
          const idx = backend.foodItems.findIndex((fi) => fi.id === id);
          if (idx >= 0) backend.foodItems.splice(idx, 1);
          return send(204, {});
        }
      }

      if (table === "carts") {
        if (!user) return send(401, { error: "Unauthorized" });
        if (req.method === "GET") {
          const c = backend.carts.get(user.id) || null;
          return send(200, isSingle ? c : c ? [c] : []);
        }
        if (req.method === "POST") {
          let c = backend.carts.get(user.id);
          if (!c) {
            c = { id: crypto.randomUUID(), user_id: user.id };
            backend.carts.set(user.id, c);
          }
          return send(201, isSingle ? c : [c]);
        }
      }

      if (table === "cart_items") {
        if (!user) return send(401, { error: "Unauthorized" });
        const c = backend.carts.get(user.id);
        if (req.method === "GET") {
          const rows = c
            ? backend.cartItems
                .filter((ci) => ci.cart_id === c.id)
                .map((ci) => ({
                  ...ci,
                  food_items: backend.foodItems.find((fi) => fi.id === ci.food_item_id),
                }))
            : [];
          return send(200, rows);
        }
        if (req.method === "POST") {
          const existing = backend.cartItems.find(
            (ci) => ci.cart_id === body.cart_id && ci.food_item_id === body.food_item_id
          );
          if (existing) existing.quantity = body.quantity;
          else backend.cartItems.push({ id: crypto.randomUUID(), ...body });
          return send(201, body);
        }
        if (req.method === "DELETE") {
          const cartId = (sp.get("cart_id") || "").replace("eq.", "");
          const foodId = (sp.get("food_item_id") || "").replace("eq.", "");
          for (let i = backend.cartItems.length - 1; i >= 0; i--) {
            if (backend.cartItems[i].cart_id === cartId && (!foodId || backend.cartItems[i].food_item_id === foodId)) {
              backend.cartItems.splice(i, 1);
            }
          }
          return send(204, {});
        }
      }

      if (table === "orders") {
        if (!user) return send(401, { error: "Unauthorized" });
        let rows = backend.orders.filter((o) => profile?.role === "admin" || o.user_id === user.id);
        rows = applyEqFilters(rows).map((o) => ({
          ...o,
          order_items: backend.orderItems.filter((oi) => oi.order_id === o.id),
          order_status_history: backend.statusHistory.filter((h) => h.order_id === o.id),
          profiles: backend.profiles.get(o.user_id) || null,
        }));
        rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        return send(200, isSingle ? rows[0] || null : rows);
      }

      if (table === "admin_audit_logs") {
        if (!profile || profile.role !== "admin") return send(403, { error: "Forbidden" });
        return send(200, backend.auditLogs);
      }
    }

    send(404, { error: `Unhandled route ${req.method} ${reqUrl.pathname}` });
  });

  return new Promise((resolve) => {
    staticServer.listen(0, "127.0.0.1", () => {
      apiServer.listen(0, "127.0.0.1", () => {
        resolve({
          staticServer,
          apiServer,
          staticUrl: `http://127.0.0.1:${staticServer.address().port}`,
          apiUrl: `http://127.0.0.1:${apiServer.address().port}`,
        });
      });
    });
  });
}

/* ============================================================================
   2. Minimal Chrome CDP Client via Node 24 built-in WebSocket
   ============================================================================ */
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  async waitFor(fnExpr, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = await this.eval(fnExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`Timeout waiting for: ${fnExpr}`);
  }

  async close() {
    this.ws?.close();
  }
}

async function launchBrowser() {
  const userDataDir = path.join(artifactsDir, `chrome-prof-${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const wsEndpoint = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Chrome startup timeout: " + stderr)), 12000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\r\n]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });

  // Fetch page target websocket URL
  const port = new URL(wsEndpoint).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page") || targets[0];
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  return { proc, cdp, userDataDir };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  const backend = createTestBackendState();
  const { staticServer, apiServer, staticUrl, apiUrl } = await startServers(backend);
  const { proc, cdp, userDataDir } = await launchBrowser();

  const consoleErrors = [];
  const pageErrors = [];
  cdp.ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Runtime.exceptionThrown") {
      pageErrors.push(m.params?.exceptionDetails?.exception?.description || "Runtime exception");
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
      const txt = (m.params.args || []).map((a) => a.value || a.description).join(" ");
      // Ignore expected 4xx test fetches logged by browser if any
      if (!txt.includes("Failed to load resource")) consoleErrors.push(txt);
    }
  });

  // Inject test runtime config + mock RazorpayCheckout constructor on every page load
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      window.__CANTEEN_CONFIG__ = {
        CANTEEN_NAME: "CampusBite College Canteen",
        SUPABASE_URL: "${apiUrl}",
        SUPABASE_ANON_KEY: "test_anon_key_valid_length_0123456789",
        BACKEND_URL: "${apiUrl}",
        RAZORPAY_KEY_ID: "rzp_test_key123"
      };
      window.__RAZORPAY_TEST_MODE__ = "success";
      window.Razorpay = function(opts) {
        return {
          on: function(ev, cb) { this._failCb = cb; },
          open: function() {
            setTimeout(() => {
              if (window.__RAZORPAY_TEST_MODE__ === "cancel") {
                opts.modal?.ondismiss?.();
              } else if (window.__RAZORPAY_TEST_MODE__ === "fail") {
                this._failCb?.({ error: { description: "Simulated UPI bank timeout" } });
              } else {
                opts.handler({
                  razorpay_order_id: opts.order_id,
                  razorpay_payment_id: "pay_test_" + Date.now(),
                  razorpay_signature: "valid_test_sig"
                });
              }
            }, 80);
          }
        };
      };
    `,
  });

  const navigateAndWait = async (relUrl) => {
    await cdp.send("Page.navigate", { url: `${staticUrl}/${relUrl}` });
    await cdp.waitFor(`document.readyState === 'complete'`);
    await new Promise((r) => setTimeout(r, 350));
  };

  const setViewport = async (width, height) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 640,
    });
  };

  const capturePng = async (filename) => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(artifactsDir, filename), Buffer.from(data, "base64"));
  };

  try {
    console.log("1. Checking Landing Page (Desktop 1440px & Mobile 390px)...");
    await setViewport(1440, 900);
    await navigateAndWait("index.html");
    try {
      await cdp.waitFor(`document.querySelectorAll('#preview-menu-grid .preview-dish-card').length === 4`);
    } catch (waitErr) {
      const dbg = await cdp.eval(`JSON.stringify({
        cards: document.querySelectorAll('#preview-menu-grid .preview-dish-card').length,
        empty: document.getElementById('preview-empty-msg')?.textContent,
        bannerHidden: document.getElementById('config-warning-banner')?.hidden,
        cfg: window.__CANTEEN_CONFIG__
      })`);
      console.error("Landing debug:", dbg, "consoleErrors:", consoleErrors, "pageErrors:", pageErrors);
      throw waitErr;
    }
    await cdp.eval(`document.getElementById('preview-menu-grid').scrollIntoView()`);
    await cdp.waitFor(`[...document.images].every(i => i.complete && i.naturalWidth > 0)`);
    await cdp.eval(`window.scrollTo(0, 0)`);
    const landingOverflowDesktop = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    const brokenLandingImgs = await cdp.eval(
      `[...document.images].filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src)`
    );
    assert(!landingOverflowDesktop, "Landing page overflows horizontally at 1440px");
    assert(brokenLandingImgs.length === 0, `Broken images on landing: ${brokenLandingImgs.join(", ")}`);
    await capturePng("01-landing-desktop.png");

    await setViewport(390, 844);
    await new Promise((r) => setTimeout(r, 150));
    const landingOverflowMobile = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    assert(!landingOverflowMobile, "Landing page overflows horizontally at 390px");
    await capturePng("02-landing-mobile.png");

    // 2. Test Student Registration with Brevo OTP (invalid OTP, valid OTP, profile + password completion)
    console.log("2. Testing Student Registration + OTP validation + Password Setup + Duplicate checks...");
    await setViewport(1440, 900);
    await navigateAndWait("register.html?role=student");
    await cdp.eval(`
      document.getElementById('register-email').value = 'aarav.student@college.edu';
      document.getElementById('send-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('register-otp-form').hidden`);
    const studentOtp = backend.otps.at(-1).code;

    // Test invalid OTP first
    await cdp.eval(`
      '000000'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-register-otp-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('otp-code-error').textContent.includes('Invalid OTP')`);

    // Now test valid OTP
    await cdp.eval(`
      '${studentOtp}'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('profile-completion-form').hidden`);

    await cdp.eval(`
      document.getElementById('profile-full-name').value = 'Aarav Sharma';
      document.getElementById('profile-phone').value = '9876543210';
      document.getElementById('profile-password').value = 'StudentPass123!';
      document.getElementById('profile-confirm-password').value = 'StudentPass123!';
      document.getElementById('student-roll-number').value = 'CS2026-042';
      document.getElementById('student-course').value = 'B.Tech CSE';
      document.getElementById('student-division').value = 'A';
      document.getElementById('student-semester').value = 'Sem 5';
      document.getElementById('complete-profile-btn').click();
    `);
    await cdp.waitFor(`location.pathname.endsWith('/student-dashboard.html')`);
    await cdp.waitFor(`document.getElementById('welcome-title').textContent.includes('Aarav Sharma')`);

    // 3. Test Unauthorized Admin Access by Student
    console.log("3. Testing Unauthorized Admin Access guard & Post-Signup Order Session...");
    await navigateAndWait("admin-dashboard.html");
    await cdp.waitFor(`location.pathname.endsWith('/student-dashboard.html')`);

    // 4. Test Menu Browsing, Cart Persistence, Cash at Counter Checkout (right after registration!), Receipt & Tracking
    console.log("4. Testing Student Menu, Cart Persistence, Cash Checkout & Receipt...");
    await cdp.waitFor(`document.querySelectorAll('#all-food-grid .food-card').length === 4`);
    // Verify Profile Dropdown toggles cleanly
    await cdp.eval(`document.getElementById('profile-dropdown-trigger').click()`);
    await cdp.waitFor(`!document.getElementById('profile-dropdown-panel').hidden`);
    await cdp.eval(`document.getElementById('profile-dropdown-trigger').click()`);
    await capturePng("04-student-dashboard.png");

    await setViewport(390, 844);
    await new Promise((r) => setTimeout(r, 120));
    await capturePng("12-student-dashboard-mobile.png");
    await setViewport(1440, 900);

    // Verify Sold Out item button is disabled
    const soldOutDisabled = await cdp.eval(`
      [...document.querySelectorAll('#all-food-grid .food-card')]
        .find(c => c.textContent.includes('Samosa'))
        .querySelector('[data-action="add-to-cart"]').disabled
    `);
    assert(soldOutDisabled === true, "Sold out item button must be disabled");

    // Add Crispy Masala Dosa (qty 2) to cart
    await cdp.eval(`
      const dosaCard = [...document.querySelectorAll('#all-food-grid .food-card')]
        .find(c => c.textContent.includes('Masala Dosa'));
      dosaCard.querySelector('[data-action="inc"]').click();
      dosaCard.querySelector('[data-action="add-to-cart"]').click();
    `);
    await cdp.waitFor(`document.getElementById('header-cart-count').textContent === '2'`);

    await navigateAndWait("cart.html");
    await cdp.waitFor(`document.querySelectorAll('#cart-items-list .cart-item-card').length === 1`);
    // Refresh page and confirm cart persists
    await navigateAndWait("cart.html");
    await cdp.waitFor(`document.getElementById('summary-total').textContent.includes('130.00')`);

    await navigateAndWait("checkout.html");
    await cdp.waitFor(`!document.getElementById('checkout-layout').hidden`);
    const hasTeacherDeliveryOnStudent = await cdp.eval(`document.getElementById('teacher-delivery-box') !== null`);
    assert(!hasTeacherDeliveryOnStudent, "Student checkout must NEVER show Campus Desk Delivery option");

    // Verify checkout requires picking a 6:00 AM - 8:00 PM pickup time slot before submitting
    const slotCount = await cdp.eval(`document.querySelectorAll('#checkout-pickup-slot option[value]:not([value=""])').length`);
    const slotBounds = await cdp.eval(`JSON.stringify({
      first: document.querySelectorAll('#checkout-pickup-slot option[value]:not([value=""])')[0]?.value,
      last: [...document.querySelectorAll('#checkout-pickup-slot option[value]:not([value=""])')].at(-1)?.value
    })`);
    assert(slotCount === 28, `Expected 28 slots from 6 AM to 8 PM, got ${slotCount}`);
    assert(JSON.parse(slotBounds).first === "06:00-06:30" && JSON.parse(slotBounds).last === "19:30-20:00", `Unexpected slot bounds: ${slotBounds}`);
    await cdp.eval(`
      document.querySelector("input[name='payment_method'][value='COD']").click();
      document.getElementById('place-order-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('pickup-slot-error')?.textContent.includes('6:00 AM')`);

    // Pick 11:00 AM - 11:30 AM slot via interactive slot button & capture checkout schedule screenshot
    await cdp.eval(`
      document.querySelector('.pickup-slot-btn[data-slot-value="11:00-11:30"]').click();
    `);
    await cdp.waitFor(`document.getElementById('checkout-pickup-slot').value === '11:00-11:30'`);
    await capturePng("04c-student-checkout-schedule.png");

    await cdp.eval(`document.getElementById('place-order-btn').click();`);
    await cdp.waitFor(`location.pathname.endsWith('/receipt.html')`);
    await cdp.waitFor(`document.getElementById('receipt-token-number').textContent === 'C101'`);
    const studentReceiptText = await cdp.eval(`document.getElementById('fulfillment-message').textContent`);
    assert(studentReceiptText.includes("canteen counter using your token number"), "Missing student pickup receipt message");
    const studentReceiptSlot = await cdp.eval(`document.getElementById('receipt-pickup-slot')?.textContent`);
    assert(studentReceiptSlot && studentReceiptSlot.includes("11:00 AM"), `Missing pickup schedule on receipt: ${studentReceiptSlot}`);
    await capturePng("05-student-receipt.png");

    // Check Order Tracking & Order History (including mobile 390px order history screenshot)
    await navigateAndWait("order-tracking.html");
    await cdp.waitFor(`document.getElementById('tracking-token').textContent === 'C101'`);
    const trackingSlot = await cdp.eval(`document.getElementById('tracking-pickup-slot')?.textContent`);
    assert(trackingSlot && trackingSlot.includes("11:00 AM"), `Missing pickup slot on order tracking: ${trackingSlot}`);
    await navigateAndWait("order-history.html");
    await cdp.waitFor(`document.querySelectorAll('#history-list .history-order-card').length === 1`);
    const historyText = await cdp.eval(`document.getElementById('history-list').textContent`);
    assert(historyText.includes("11:00 AM"), "Missing pickup schedule on order history");
    await setViewport(390, 844);
    await new Promise((r) => setTimeout(r, 150));
    await capturePng("07-order-history-mobile.png");

    // 9-viewport responsive sweep across all customer portal pages (mobile, tablet, desktop)
    const sweepLayoutCheck = `(() => {
      if (document.documentElement.scrollWidth > window.innerWidth + 1) {
        return 'scrollWidth=' + document.documentElement.scrollWidth + ' > innerWidth=' + window.innerWidth + ' on ' + location.pathname;
      }
      const controls = document.querySelectorAll('button, .btn, select, input:not([type="hidden"]), textarea');
      for (const el of controls) {
        if (el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        let inHorizScroller = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === 'auto' || ox === 'scroll') { inHorizScroller = true; break; }
        }
        if (!inHorizScroller && (rect.left < -2 || rect.right > window.innerWidth + 2)) {
          return 'Clipped control ' + (el.id || el.className || el.tagName) + ' at ' + window.innerWidth + 'px: [' + Math.round(rect.left) + ',' + Math.round(rect.right) + '] on ' + location.pathname;
        }
      }
      return '';
    })()`;

    const customerWidths = [360, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
    const sweepCurrentPageAllWidths = async () => {
      for (const width of customerWidths) {
        const height = width <= 430 ? 844 : width <= 1024 ? 1024 : 900;
        await setViewport(width, height);
        await new Promise((r) => setTimeout(r, 80));
        const issue = await cdp.eval(sweepLayoutCheck);
        assert(!issue, issue);
      }
      await setViewport(1440, 900);
    };

    // 1. Student Dashboard
    await setViewport(1440, 900);
    await navigateAndWait("student-dashboard.html");
    await cdp.waitFor(`document.querySelectorAll('#all-food-grid .food-card').length > 0`);
    await sweepCurrentPageAllWidths();

    // 2. Food Details + add temporary item so populated Cart & Checkout layouts are swept cleanly
    await navigateAndWait("food-details.html?id=food-1");
    await cdp.waitFor(`(() => {
      const c = document.getElementById('food-details-card');
      return Boolean(c && !c.hidden && document.getElementById('detail-name')?.textContent?.trim().length > 0);
    })()`);
    await sweepCurrentPageAllWidths();

    await cdp.eval(`document.getElementById('detail-add-cart-btn')?.click()`);
    await cdp.waitFor(`Number(document.querySelector('[data-cart-badge]')?.textContent || '0') >= 1`);

    // 3. Cart & Checkout (populated state across all 9 breakpoints)
    await navigateAndWait("cart.html");
    await cdp.waitFor(`(() => { const l = document.getElementById('cart-layout'); return Boolean(l && !l.hidden && document.querySelectorAll('#cart-items-list > *').length > 0); })()`);
    await sweepCurrentPageAllWidths();

    await navigateAndWait("checkout.html");
    await cdp.waitFor(`(() => { const l = document.getElementById('checkout-layout'); return Boolean(l && !l.hidden && document.getElementById('place-order-btn')); })()`);
    await sweepCurrentPageAllWidths();

    // 4. Order Tracking & Order History (ends on Order History where #logout-btn lives)
    await navigateAndWait("order-tracking.html");
    await cdp.waitFor(`document.getElementById('tracking-token')?.textContent === 'C101'`);
    await sweepCurrentPageAllWidths();

    await navigateAndWait("order-history.html");
    await cdp.waitFor(`document.querySelectorAll('#history-list .history-order-card').length === 1`);
    await sweepCurrentPageAllWidths();

    await setViewport(1440, 900);

    // Logout & verify returning to login.html NEVER auto-redirects to old student account, then sign in with Email & Password
    await cdp.eval(`document.getElementById('logout-btn').click()`);
    await cdp.waitFor(`location.pathname.endsWith('/login.html')`);
    await navigateAndWait("login.html");
    await cdp.waitFor(`location.pathname.endsWith('/login.html')`);
    const leftoverSbKeys = await cdp.eval(
      `Object.keys(localStorage).filter((k) => k.startsWith('sb-') && k.includes('auth-token'))`
    );
    assert(leftoverSbKeys.length === 0, `Logout left stale Supabase tokens in localStorage: ${leftoverSbKeys.join(", ")}`);
    await capturePng("03-login-desktop.png");

    await cdp.eval(`
      document.getElementById('login-password-email').value = 'aarav.student@college.edu';
      document.getElementById('login-password-input').value = 'WrongPass!';
      document.getElementById('login-password-submit-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('auth-error-text').textContent.includes('Invalid email or password')`);

    await cdp.eval(`
      document.getElementById('login-password-input').value = 'StudentPass123!';
      document.getElementById('login-password-submit-btn').click();
    `);
    await cdp.waitFor(`location.pathname.endsWith('/student-dashboard.html')`);
    await cdp.waitFor(`document.getElementById('welcome-title').textContent.includes('Aarav Sharma')`);

    // Student logout
    await cdp.eval(`document.getElementById('logout-btn').click()`);
    await cdp.waitFor(`location.pathname.endsWith('/login.html')`);

    // 5. Test Duplicate Roll Number Rejection on second student
    console.log("5. Testing Duplicate Roll Number Rejection...");
    await navigateAndWait("register.html?role=student");
    await cdp.eval(`
      document.getElementById('register-email').value = 'other.student@college.edu';
      document.getElementById('send-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('register-otp-form').hidden`);
    const dupOtp = backend.otps.at(-1).code;
    await cdp.eval(`
      '${dupOtp}'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('profile-completion-form').hidden`);
    await cdp.eval(`
      document.getElementById('profile-full-name').value = 'Duplicate Tester';
      document.getElementById('profile-phone').value = '9111222333';
      document.getElementById('profile-password').value = 'DupPass123!';
      document.getElementById('profile-confirm-password').value = 'DupPass123!';
      document.getElementById('student-roll-number').value = 'CS2026-042';
      document.getElementById('student-course').value = 'B.Tech';
      document.getElementById('student-division').value = 'B';
      document.getElementById('student-semester').value = 'Sem 3';
      document.getElementById('complete-profile-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('auth-error-text').textContent.includes('Roll Number is already registered')`);
    // Clear auth session before teacher test
    await cdp.eval(`localStorage.clear()`);

    // 6. Test Teacher Registration + Razorpay Failed/Success + 20-Min Countdown Refresh Persistence
    console.log("6. Testing Teacher Registration, Razorpay Payment & 20-Min Refresh Countdown...");
    await navigateAndWait("register.html?role=teacher");
    await cdp.eval(`
      document.getElementById('register-email').value = 'meera.faculty@college.edu';
      document.getElementById('send-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('register-otp-form').hidden`);
    const teacherOtp = backend.otps.at(-1).code;
    await cdp.eval(`
      '${teacherOtp}'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-register-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('profile-completion-form').hidden`);
    await cdp.eval(`
      document.getElementById('profile-full-name').value = 'Prof. Meera Deshmukh';
      document.getElementById('profile-phone').value = '9822001122';
      document.getElementById('profile-password').value = 'FacultyPass123!';
      document.getElementById('profile-confirm-password').value = 'FacultyPass123!';
      document.getElementById('teacher-id').value = 'FAC-108';
      document.getElementById('teacher-delivery-location').value = 'CS Staffroom, Block B';
      document.getElementById('complete-profile-btn').click();
    `);
    await cdp.waitFor(`location.pathname.endsWith('/teacher-dashboard.html')`);
    await cdp.waitFor(`document.querySelectorAll('#all-food-grid .food-card').length === 4`);
    await capturePng("04b-teacher-dashboard.png");

    // Add Paneer Roll to teacher cart
    await cdp.eval(`
      const rollCard = [...document.querySelectorAll('#all-food-grid .food-card')]
        .find(c => c.textContent.includes('Paneer Tikka'));
      rollCard.querySelector('[data-action="add-to-cart"]').click();
    `);
    await cdp.waitFor(`document.getElementById('header-cart-count').textContent === '1'`);

    // Test Cancelled Razorpay then Successful Razorpay
    await navigateAndWait("checkout.html");
    await cdp.waitFor(`!document.getElementById('checkout-layout').hidden`);
    const hasTeacherPickupSelect = await cdp.eval(`document.getElementById('checkout-pickup-slot') !== null`);
    assert(!hasTeacherPickupSelect, "Teacher checkout must NOT include student pickup slot box");
    await cdp.eval(`window.__RAZORPAY_TEST_MODE__ = 'cancel'; document.getElementById('place-order-btn').click();`);
    await cdp.waitFor(`document.getElementById('checkout-error-text').textContent.includes('cancelled')`);

    await cdp.eval(`window.__RAZORPAY_TEST_MODE__ = 'success'; document.getElementById('place-order-btn').click();`);
    await cdp.waitFor(`location.pathname.endsWith('/receipt.html')`);
    await cdp.waitFor(`document.getElementById('receipt-token-number').textContent === 'C102'`);
    const timerBeforeReload = await cdp.eval(`document.getElementById('teacher-countdown-display').textContent`);
    assert(/^(19|20):\d{2}$/.test(timerBeforeReload), `Unexpected teacher countdown: ${timerBeforeReload}`);
    const hasProgressBar = await cdp.eval(`!document.getElementById('receipt-delivery-progress')?.hidden`);
    assert(hasProgressBar, "Expected visible delivery progress bar on Teacher receipt");
    await capturePng("06-teacher-receipt-countdown.png");

    // Verify countdown survives reload without resetting to 20:00
    await new Promise((r) => setTimeout(r, 1500));
    await cdp.send("Page.reload");
    await cdp.waitFor(`!document.getElementById('receipt-sheet')?.hidden && /^\\d{2}:\\d{2}$/.test(document.getElementById('teacher-countdown-display')?.textContent || '')`);
    const timerAfterReload = await cdp.eval(`document.getElementById('teacher-countdown-display').textContent`);
    assert(timerAfterReload !== "20:00" && timerAfterReload <= timerBeforeReload, `Countdown did not persist accurately across reload (${timerBeforeReload} -> ${timerAfterReload})`);

    // Also test expired OTP rejection via the "Login with OTP" tab
    await cdp.eval(`localStorage.clear()`);
    await navigateAndWait("login.html");
    await cdp.eval(`
      document.getElementById('tab-login-otp').click();
      document.getElementById('login-email').value = 'meera.faculty@college.edu';
      document.getElementById('send-login-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('login-otp-form').hidden`);
    const expiredOtpRec = backend.otps.at(-1);
    expiredOtpRec.expiresAt = Date.now() - 1000;
    await cdp.eval(`
      '${expiredOtpRec.code}'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-login-otp-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('otp-code-error').textContent.includes('expired')`);
    await cdp.eval(`localStorage.clear()`);

    // 7. Test Admin Login via OTP tab, Dashboard Charts, User Management, Menu Update & Organized Order Queue
    console.log("7. Testing Admin Login, Analytics, Users, Menu & Order Fulfillment...");
    await navigateAndWait("login.html");
    await cdp.eval(`
      document.getElementById('tab-login-otp').click();
      document.getElementById('login-email').value = 'admin@college.edu';
      document.getElementById('send-login-otp-btn').click();
    `);
    await cdp.waitFor(`!document.getElementById('login-otp-form').hidden`);
    const adminOtp = backend.otps.at(-1).code;
    await cdp.eval(`
      '${adminOtp}'.split('').forEach((c, i) => document.getElementById('otp-digit-' + i).value = c);
      document.getElementById('verify-login-otp-btn').click();
    `);
    await cdp.waitFor(`location.pathname.endsWith('/admin-dashboard.html')`);
    await cdp.waitFor(`document.getElementById('kpi-total-orders').textContent.includes('2')`);
    await cdp.waitFor(`document.querySelectorAll('#schedule-prep-grid .schedule-slot-card').length === 1`);
    const adminDashSchedText = await cdp.eval(`document.getElementById('schedule-prep-grid').textContent`);
    assert(
      adminDashSchedText.includes("11:00 AM") &&
        adminDashSchedText.includes("Crispy Masala Dosa") &&
        adminDashSchedText.includes("C101"),
      `Admin dashboard schedule section missing expected prep details: ${adminDashSchedText}`
    );
    await capturePng("08-admin-dashboard.png");

    // Trigger "Mark Preparing" directly from Admin Dashboard Schedule Prep card & confirm C101 updates
    await cdp.eval(`document.querySelector('#schedule-prep-grid [data-action="prep-slot"]').click()`);
    await cdp.waitFor(`document.getElementById('schedule-prep-grid').textContent.includes('Preparing')`);

    // Admin Users
    await navigateAndWait("admin-users.html");
    await cdp.waitFor(`document.querySelectorAll('#users-tbody tr').length === 2`);

    // Admin Menu
    await navigateAndWait("admin-menu.html");
    await cdp.waitFor(`document.querySelectorAll('#admin-menu-tbody tr').length === 4`);

    // Admin Orders: verify C101 displays 11:00 AM schedule slot, mark C102 Delivered, & test slot filter
    await navigateAndWait("admin-orders.html");
    await cdp.waitFor(`document.querySelectorAll('#admin-orders-list .admin-order-card').length === 2`);
    const adminOrdersC101 = await cdp.eval(`
      [...document.querySelectorAll('#admin-orders-list .admin-order-card')]
        .find(r => r.textContent.includes('C101'))?.textContent || ''
    `);
    assert(
      adminOrdersC101.includes("11:00 AM") && adminOrdersC101.includes("Preparing"),
      `Admin orders card C101 missing schedule/preparing status: ${adminOrdersC101}`
    );
    await capturePng("09-admin-orders.png");

    // Verify Admin Slot Filter isolates only C101 (11:00-11:30), then reset filter
    await cdp.eval(`(() => {
      const sf = document.getElementById('orders-slot-filter');
      sf.value = '11:00-11:30';
      sf.dispatchEvent(new Event('change'));
    })()`);
    await cdp.waitFor(`document.querySelectorAll('#admin-orders-list .admin-order-card').length === 1`);
    await cdp.eval(`(() => {
      const sf = document.getElementById('orders-slot-filter');
      sf.value = 'all';
      sf.dispatchEvent(new Event('change'));
    })()`);
    await cdp.waitFor(`document.querySelectorAll('#admin-orders-list .admin-order-card').length === 2`);
    await cdp.eval(`
      const cardC102 = [...document.querySelectorAll('#admin-orders-list .admin-order-card')].find(r => r.textContent.includes('C102'));
      cardC102.querySelector('[data-action="complete"]').click();
    `);
    await cdp.waitFor(`
      [...document.querySelectorAll('#admin-orders-list .admin-order-card')].every(r => !r.textContent.includes('C102')) ||
      [...document.querySelectorAll('#audit-log-list .audit-log-row')].some(a => a.textContent.includes('C102'))
    `);

    // Also test collecting COD cash on C101
    await cdp.eval(`
      const cardC101 = [...document.querySelectorAll('#admin-orders-list .admin-order-card')].find(r => r.textContent.includes('C101'));
      cardC101.querySelector('[data-action="mark-paid"]').click();
    `);
    await cdp.waitFor(`document.getElementById('confirm-dialog').open`);
    await cdp.eval(`document.querySelector('#confirm-dialog [data-action="dialog-confirm"]').click()`);
    await cdp.waitFor(`
      [...document.querySelectorAll('#admin-orders-list .admin-order-card')]
        .find(r => r.textContent.includes('C101'))?.textContent.includes('Paid')
    `);

    // Verify Teacher receipt now displays DELIVERED (countdown stopped!)
    const teacherOrderId = backend.orders.find((o) => o.token_number === "C102").id;
    const studentOrderId = backend.orders.find((o) => o.token_number === "C101").id;
    await navigateAndWait(`receipt.html?order_id=${teacherOrderId}`);
    await cdp.waitFor(`document.getElementById('teacher-countdown-display').textContent === 'DELIVERED'`);

    // Verify Admin Food Price Update & User Disable/Reactivate
    console.log("8. Testing Admin Menu Edit, User Disable/Reactivate & Mobile Responsiveness...");
    await navigateAndWait("admin-menu.html");
    await cdp.waitFor(`document.querySelectorAll('#admin-menu-tbody tr').length === 4`);
    await cdp.eval(`
      document.querySelector('#admin-menu-tbody tr [data-action="edit"]').click();
      document.getElementById('food-price').value = '75';
      document.getElementById('save-food-btn').click();
    `);
    await cdp.waitFor(`document.getElementById('admin-menu-tbody').textContent.includes('75.00')`);

    await navigateAndWait("admin-users.html");
    await cdp.waitFor(`document.querySelectorAll('#users-tbody tr').length === 2`);
    await cdp.eval(`document.querySelector('#users-tbody tr [data-action="toggle-active"]').click()`);
    await cdp.waitFor(`document.getElementById('confirm-dialog').open`);
    await cdp.eval(`document.querySelector('#confirm-dialog [data-action="dialog-confirm"]').click()`);
    await cdp.waitFor(`document.getElementById('users-tbody').textContent.includes('Disabled')`);

    // Multi-viewport responsive check across all 9 target widths (360px -> 1920px)
    const ALL_VIEWPORTS = [
      [360, 780],
      [375, 812],
      [390, 844],
      [430, 932],
      [768, 1024],
      [1024, 768],
      [1280, 800],
      [1440, 900],
      [1920, 1080],
    ];

    for (const [vw, vh] of ALL_VIEWPORTS) {
      await setViewport(vw, vh);
      for (const adminPage of ["admin-dashboard.html", "admin-orders.html", "admin-menu.html", "admin-users.html"]) {
        await navigateAndWait(adminPage);
        const ov = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
        assert(!ov, `Horizontal overflow on ${adminPage} at ${vw}x${vh}`);
        if (vw === 390 && adminPage === "admin-orders.html") await capturePng("10-admin-orders-mobile.png");
        if (vw === 390 && adminPage === "admin-users.html") await capturePng("11-admin-users-mobile.png");
      }
    }

    // Check receipt PDF generation does not throw + verify mobile receipt
    await setViewport(390, 844);
    await navigateAndWait(`receipt.html?order_id=${studentOrderId}`);
    const receiptOverflow = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    assert(!receiptOverflow, `Horizontal overflow on student receipt at 390px`);
    await capturePng("11-student-receipt-mobile.png");
    await cdp.eval(`document.getElementById('download-pdf-btn').click()`);

    // Verify public & auth pages across 360px, 768px, 1280px, 1920px after logging out
    await cdp.eval(`localStorage.clear()`);
    for (const [vw, vh] of [[360, 780], [390, 844], [768, 1024], [1280, 800], [1920, 1080]]) {
      await setViewport(vw, vh);
      for (const pubPage of ["index.html", "login.html", "register.html"]) {
        await navigateAndWait(pubPage);
        const ov = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
        assert(!ov, `Horizontal overflow on ${pubPage} at ${vw}x${vh}`);
      }
    }

    assert(pageErrors.length === 0, `Uncaught page exceptions: ${pageErrors.join(" | ")}`);
    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(" | ")}`);

    console.log("ALL END-TO-END CHROME CDP TESTS PASSED SUCCESSFULLY!");
    console.log("Screenshots saved in tests/artifacts/ for visual review.");
  } catch (err) {
    console.error("TEST FAILURE DETAILS:", err?.stack || err);
    throw err;
  } finally {
    await cdp.close();
    proc.kill("SIGKILL");
    staticServer.close();
    apiServer.close();
    await new Promise((r) => setTimeout(r, 400));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows Chrome lock cleanup race
    }
  }
}

main().catch((err) => {
  console.error("E2E TEST SUITE FAILED:", err);
  process.exit(1);
});
