import { createClient } from "@supabase/supabase-js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function getSupabaseClients() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceRoleKey) {
    throw new HttpError(
      500,
      "Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY on backend server."
    );
  }

  const supabaseAdmin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const supabaseAnon = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return { supabaseAdmin, supabaseAnon };
}

export async function requireAuthUser(req, supabaseAdmin) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new HttpError(401, "Missing or invalid authorization token.");
  }

  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    throw new HttpError(401, "Invalid or expired session. Please sign in again.");
  }

  const { data: profile, error: profErr } = await supabaseAdmin
    .from("profiles")
    .select("*")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profErr) {
    throw new HttpError(500, "Failed to verify user profile.");
  }

  if (profile && !profile.is_active) {
    throw new HttpError(403, "Your account is currently disabled. Contact the canteen administrator.");
  }

  return { user: userData.user, profile: profile || null };
}

export async function requireCompletedUser(req, supabaseAdmin) {
  const { user, profile } = await requireAuthUser(req, supabaseAdmin);
  if (!profile || !profile.profile_completed) {
    throw new HttpError(403, "Please complete your profile registration before continuing.");
  }
  return { user, profile };
}

export async function requireAdminUser(req, supabaseAdmin) {
  const { user, profile } = await requireCompletedUser(req, supabaseAdmin);
  if (profile.role !== "admin") {
    throw new HttpError(403, "Administrator access required.");
  }
  return { user, profile };
}

/**
 * Wraps an async Express route handler so HttpError and unexpected errors
 * are forwarded uniformly to the JSON error middleware.
 */
export function asyncRoute(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
