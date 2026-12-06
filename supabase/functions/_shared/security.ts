import { createClient } from "npm:@supabase/supabase-js@2";

export const EDGE_LIMITS = {
  convert: { bytes: 12_100_000, user: 20, dailyUser: 200 },
  cowriter: { bytes: 1_500_000, user: 30, dailyUser: 300 },
  "sb-analyze": { bytes: 500_000, user: 30, dailyUser: 300 },
  "sb-image": { bytes: 18_100_000, user: 10, dailyUser: 100 },
  "sb-inspect": { bytes: 13_100_000, user: 25, dailyUser: 200 },
  voice: { bytes: 400_000, user: 12, dailyUser: 100 },
} as const;

export type EdgeEndpoint = keyof typeof EDGE_LIMITS;

const DEFAULT_ALLOWED_ORIGINS = [
  "https://scriptcraft.dev",
  "https://www.scriptcraft.dev",
  "https://script-spark-ai-08.aabidaaabdul.workers.dev",
] as const;

function resolveAllowedOrigins(): string[] {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : [...DEFAULT_ALLOWED_ORIGINS];
}

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  const allowedOrigins = resolveAllowedOrigins();
  const allowOrigin =
    origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0];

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
  const origin = request.headers.get("origin");
  if (origin && !resolveAllowedOrigins().includes(origin)) {
    return jsonResponse(request, { error: "Origin not permitted." }, 403);
  }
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

  if (
    !supabaseUrl ||
    !publishableKey ||
    !serviceRoleKey ||
    supabaseUrl.toLowerCase().includes("qtynrzsmfauvxxnqfmgg") ||
    !supabaseUrl.toLowerCase().includes("gxmpbmxddvdxjwtdfrxv")
  ) {
    return jsonResponse(request, { error: "Backend protection is not configured." }, 503);
  }

  const policy = EDGE_LIMITS[endpoint];
  const auth = request.headers.get("authorization");
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
    return jsonResponse(
      request,
      { error: "Authentication required. Sign in to use studio tools." },
      401,
      { "WWW-Authenticate": 'Bearer realm="ScriptForge"' },
    );
  }

  const token = auth.slice(7).trim();
  if (!token || token.length > 8192 || !/^[A-Za-z0-9._-]+$/.test(token)) {
    return jsonResponse(request, { error: "Invalid session." }, 401);
  }

  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    return jsonResponse(request, { error: "Session expired. Sign in again." }, 401);
  }
  const subject = `user:${data.user.id}`;

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const bucketPath = `/api/${endpoint}`;
  for (const [windowSeconds, limit, suffix] of [
    [60, policy.user, "minute"],
    [86400, policy.dailyUser, "day"],
  ] as const) {
    const { data: limitRows, error: limitError } = await admin.rpc("consume_shared_rate_limit", {
      p_subject: subject,
      p_bucket: `${bucketPath}:${suffix}`,
      p_window_seconds: windowSeconds,
      p_limit: limit,
    });
    const row = Array.isArray(limitRows) ? limitRows[0] : limitRows;
    if (limitError || !row) {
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
