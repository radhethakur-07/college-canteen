import { APP_CONFIG, isBackendConfigured, isSupabaseConfigured } from "./config.js";

let clientInstance = null;

/**
 * Returns the singleton Supabase browser client.
 */
export function getSupabaseClient() {
  if (clientInstance) return clientInstance;

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    throw new Error("Supabase SDK failed to load. Check js/vendor/supabase.min.js.");
  }

  clientInstance = window.supabase.createClient(
    APP_CONFIG.SUPABASE_URL,
    APP_CONFIG.SUPABASE_ANON_KEY,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    }
  );
  return clientInstance;
}

/**
 * Invokes a secure server-side endpoint on the Render Node.js backend (/api/<name>).
 */
export async function invokeEdgeFunction(endpointName, payload = {}, requireAuth = false) {
  if (!isSupabaseConfigured()) {
    throw new Error(
      "Supabase is not configured yet. Update SUPABASE_URL and SUPABASE_ANON_KEY in frontend/js/config.js."
    );
  }
  if (!isBackendConfigured()) {
    throw new Error(
      "Backend URL is not configured yet. Update BACKEND_URL in frontend/js/config.js."
    );
  }

  const supabase = getSupabaseClient();
  const headers = {
    "Content-Type": "application/json",
    apikey: APP_CONFIG.SUPABASE_ANON_KEY,
  };

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (requireAuth && !session?.access_token) {
    throw new Error("Your session has expired. Please sign in again.");
  }

  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  const baseUrl = String(APP_CONFIG.BACKEND_URL).replace(/\/+$/, "");
  let response = await fetch(`${baseUrl}/api/${endpointName}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  // If access token expired mid-session, attempt one silent refresh before failing
  if (requireAuth && response.status === 401) {
    const { data: refreshData } = await supabase.auth.refreshSession().catch(() => ({ data: null }));
    const freshToken = refreshData?.session?.access_token;
    if (freshToken && freshToken !== session?.access_token) {
      headers.Authorization = `Bearer ${freshToken}`;
      response = await fetch(`${baseUrl}/api/${endpointName}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    }
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const err = new Error(data?.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.payload = data;
    throw err;
  }

  return data;
}

/**
 * Computes offset (in ms) between Supabase PostgreSQL server clock and client clock
 * so teacher countdown timers remain accurate regardless of local device clock drift.
 */
export async function getServerClockOffsetMs() {
  if (!isSupabaseConfigured()) return 0;
  try {
    const supabase = getSupabaseClient();
    const before = Date.now();
    const { data, error } = await supabase.rpc("get_server_now");
    const after = Date.now();
    if (error || !data) return 0;
    const midpoint = Math.round((before + after) / 2);
    return new Date(data).getTime() - midpoint;
  } catch {
    return 0;
  }
}
