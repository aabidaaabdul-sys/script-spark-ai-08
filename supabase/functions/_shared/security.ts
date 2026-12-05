import { createClient } from "npm:@supabase/supabase-js@2";

export const EDGE_LIMITS = {
  convert: { bytes: 12_100_000, guest: 6, user: 20, dailyGuest: 40, dailyUser: 200 },
  cowriter: { bytes: 1_500_000, guest: 10, user: 30, dailyGuest: 80, dailyUser: 300 },
  "sb-analyze": { bytes: 500_000, guest: 10, user: 30, dailyGuest: 80, dailyUser: 300 },
  "sb-image": { bytes: 18_100_000, guest: 3, user: 10, dailyGuest: 20, dailyUser: 100 },
  "sb-inspect": { bytes: 13_100_000, guest: 8, user: 25, dailyGuest: 60, dailyUser: 200 },
  voice: { bytes: 400_000, guest: 4, user: 12, dailyGuest: 25, dailyUser: 100 },
} as const;

export type EdgeEndpoint = keyof typeof EDGE_LIMITS;

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  const allowedRaw = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const allowOrigin =
    origin && (allowedRaw.length === 0 || allowedRaw.includes(origin))
      ? origin
      : allowedRaw[0] ?? "*";

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
      ...extra,
    },
  });
}

async function hmacHash(value: string): Promise<string> {
  const secret = Deno.env.get("RATE_LIMIT_HMAC_SECRET")?.trim();
  if (!secret) throw new Error("RATE_LIMIT_HMAC_SECRET missing");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    throw { status: 415, message: "Send a JSON request." };
  }
  const cl = request.headers.get("content-length");
  if (cl && (!/^\d+$/.test(cl) || Number(cl) > maxBytes)) {
    throw { status: 413, message: "Request is too large." };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw { status: 413, message: "Request is too large." };
  }
  try {
    return JSON.parse(text);
  } catch {
    throw { status: 400, message: "Invalid JSON request." };
  }
}

export async function enforceEdgeAccess(
  request: Request,
  endpoint: EdgeEndpoint,
): Promise<Response | null> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "POST") {
    return jsonResponse(request, { error: "Method not permitted." }, 405, { Allow: "POST" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const publishableKey = (
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")
  )?.trim();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();

  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    return jsonResponse(request, { error: "Backend protection is not configured." }, 503);
  }

  const policy = EDGE_LIMITS[endpoint];
  const auth = request.headers.get("authorization");
  let subject: string;
  let authenticated = false;

  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (!token || token.length > 8192) {
      return jsonResponse(request, { error: "Invalid session." }, 401);
    }
    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) {
      return jsonResponse(request, { error: "Session expired. Sign in again." }, 401);
    }
    subject = `user:${data.user.id}`;
    authenticated = true;
  } else {
    const ip =
      request.headers.get("cf-connecting-ip")?.trim() ||
      request.headers.get("x-real-ip")?.trim() ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (!ip || !/^[0-9a-fA-F:.]{3,45}$/.test(ip)) {
      return jsonResponse(request, { error: "Guest identity unavailable. Sign in or retry." }, 503);
    }
    try {
      subject = `ip:${await hmacHash(ip.toLowerCase())}`;
    } catch {
      return jsonResponse(request, { error: "Rate protection is not configured." }, 503);
    }
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const bucketPath = `/api/${endpoint}`;
  for (const [windowSeconds, limit, suffix] of [
    [60, authenticated ? policy.user : policy.guest, "minute"],
    [86400, authenticated ? policy.dailyUser : policy.dailyGuest, "day"],
  ] as const) {
    const { data, error } = await admin.rpc("consume_shared_rate_limit", {
      p_subject: subject,
      p_bucket: `${bucketPath}:${suffix}`,
      p_window_seconds: windowSeconds,
      p_limit: limit,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      return jsonResponse(request, { error: "Rate limit check unavailable.", retryable: true }, 503, {
        "Retry-After": "10",
      });
    }
    if (!row.allowed) {
      return jsonResponse(
        request,
        {
          error: "Too many requests. Please wait and retry.",
          code: "rate_limited",
          retryable: true,
          retryAfter: row.retry_after,
        },
        429,
        { "Retry-After": String(row.retry_after) },
      );
    }
  }

  return null;
}
