import "dotenv/config";
import express from "express";
import cors from "cors";
import { HttpError } from "./lib/supabaseAdmin.js";
import otpRouter from "./routes/otp.js";
import profileRouter from "./routes/profile.js";
import ordersRouter from "./routes/orders.js";
import paymentsRouter from "./routes/payments.js";
import adminRouter from "./routes/admin.js";

const app = express();
const port = Number(process.env.PORT || 10000);

// Configure CORS cleanly from ALLOWED_ORIGINS env var
const rawOrigins = String(process.env.ALLOWED_ORIGINS || "*").trim();
const allowAll = rawOrigins === "*" || rawOrigins === "";
const allowedSet = new Set(
  rawOrigins
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowAll) return callback(null, true);
      const clean = origin.replace(/\/+$/, "");
      if (allowedSet.has(clean)) return callback(null, true);
      return callback(new HttpError(403, `CORS origin blocked: ${origin}`));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "apikey",
      "x-client-info",
      "x-admin-bootstrap-secret",
      "x-razorpay-signature",
    ],
  })
);

// Preserve raw UTF-8 body buffer strictly for Razorpay webhook HMAC verification
app.use(
  express.json({
    limit: "1mb",
    verify(req, _res, buf) {
      req.rawBody = buf.toString("utf8");
    },
  })
);

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "CampusBite College Canteen Backend",
    health: "/health",
  });
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "campusbite-backend",
    timestamp: new Date().toISOString(),
  });
});

// Mount routes under /api (Render primary) and /functions/v1 (compatibility alias)
for (const prefix of ["/api", "/functions/v1"]) {
  app.use(prefix, otpRouter);
  app.use(prefix, profileRouter);
  app.use(prefix, ordersRouter);
  app.use(prefix, paymentsRouter);
  app.use(prefix, adminRouter);
}

app.use((_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error("Unhandled backend error:", err);
  return res.status(500).json({ error: "Internal server error." });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`CampusBite backend listening on port ${port}`);
});
